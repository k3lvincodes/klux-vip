import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const supabaseUrl = Deno.env.get('SUPABASE_URL')
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

if (!supabaseUrl) throw new Error('Missing SUPABASE_URL environment variable')
if (!supabaseServiceKey) throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY environment variable')

const supabase = createClient(supabaseUrl, supabaseServiceKey)
const rawAllowedOrigins = (Deno.env.get('ALLOWED_ORIGIN') || '*')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean)

function resolveAllowedOrigin(req: Request): string {
  if (rawAllowedOrigins.includes('*')) return '*'
  const reqOrigin = req.headers.get('origin')?.trim()
  if (reqOrigin && rawAllowedOrigins.includes(reqOrigin)) return reqOrigin
  return rawAllowedOrigins[0] || '*'
}

const rateLimitMap = new Map<string, { count: number; resetAt: number }>()
const RATE_LIMIT = 10
const RATE_WINDOW_MS = 60_000

function checkRateLimit(ip: string): boolean {
  const now = Date.now()
  const entry = rateLimitMap.get(ip)
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS })
    return true
  }
  if (entry.count >= RATE_LIMIT) return false
  entry.count++
  return true
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', {
      headers: {
        'Access-Control-Allow-Origin': resolveAllowedOrigin(req),
        'Access-Control-Allow-Methods': 'POST',
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
      },
    })
  }

  const ip = req.headers.get('x-forwarded-for') || 'unknown'
  if (!checkRateLimit(ip)) {
    return new Response(
      JSON.stringify({ error: 'Rate limit exceeded. Try again later.' }),
      { status: 429, headers: { 'Content-Type': 'application/json' } }
    )
  }

  const authHeader = req.headers.get('authorization')
  const token = authHeader?.replace(/^Bearer\s+/i, '').trim()
  if (!token) {
    return new Response(
      JSON.stringify({ error: 'Authentication required' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    )
  }

  let callerId: string | null = null
  const isServiceRole = token === supabaseServiceKey
  if (!isServiceRole) {
    const { data: authData, error: authErr } = await supabase.auth.getUser(token)
    if (authErr || !authData?.user) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      )
    }
    callerId = authData.user.id
  }

  try {
    const { ride_id, pickup_lat, pickup_lng, radius_meters: raw_radius = 5000 } = await req.json()
    const radius_meters = Math.max(100, Math.min(50000, raw_radius))

    if (!ride_id || !pickup_lat || !pickup_lng) {
      return new Response(
        JSON.stringify({ error: 'Missing required fields: ride_id, pickup_lat, pickup_lng' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )
    }

    const { data: ride, error: rideError } = await supabase
      .from('rides')
      .select('passenger_id, driver_id, pickup_address, dropoff_address, fare_amount, passenger:profiles(first_name)')
      .eq('id', ride_id)
      .single()

    if (rideError) {
      return new Response(
        JSON.stringify({ error: 'Ride not found' }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      )
    }

    if (!isServiceRole && callerId && ride.passenger_id !== callerId) {
      const { data: callerProfile } = await supabase
        .from('profiles')
        .select('is_super_admin')
        .eq('id', callerId)
        .maybeSingle()
      if (callerProfile?.is_super_admin !== true) {
        return new Response(
          JSON.stringify({ error: 'Forbidden' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      }
    }

    if (ride.driver_id) {
      return new Response(
        JSON.stringify({ error: 'Ride already accepted', driver_id: ride.driver_id }),
        { status: 409, headers: { 'Content-Type': 'application/json' } }
      )
    }

    const { data: nearbyDrivers, error: driversError } = await supabase.rpc(
      'find_nearby_drivers',
      {
        pickup_lat,
        pickup_lng,
        radius_meters,
      }
    )

    if (driversError) {
      return new Response(
        JSON.stringify({ error: 'Failed to find chauffeurs', details: driversError }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      )
    }

    if (!nearbyDrivers || nearbyDrivers.length === 0) {
      return new Response(
        JSON.stringify({ error: 'No chauffeurs available nearby', ride_id, retry: true }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      )
    }

    const selectedDriver = nearbyDrivers[0]

    const { data: driverProfile, error: profileError } = await supabase
      .from('profiles')
      .select('*, driver_details:profile_id(*)')
      .eq('id', selectedDriver.user_id)
      .single()

    if (profileError) {
      return new Response(
        JSON.stringify({ error: 'Failed to get chauffeur profile' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      )
    }

    const { data: driverVehicle, error: vehicleError } = await supabase
      .from('vehicles')
      .select('id')
      .eq('driver_id', selectedDriver.user_id)
      .eq('is_active', true)
      .maybeSingle()

    if (vehicleError || !driverVehicle) {
      return new Response(
        JSON.stringify({ error: 'Chauffeur has no active vehicle' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )
    }

    const { data: docsApproved, error: docsError } = await supabase.rpc('driver_documents_approved', {
      driver_uuid: selectedDriver.user_id,
    })

    if (docsError || !docsApproved) {
      return new Response(
        JSON.stringify({ error: 'Chauffeur documents not approved' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )
    }

    const { data: assignedRide, error: assignError } = await supabase
      .from('rides')
      .update({
        driver_id: selectedDriver.user_id,
        status: 'accepted',
      })
      .eq('id', ride_id)
      .is('driver_id', null)
      .select('id')
      .maybeSingle()

    if (assignError || !assignedRide) {
      return new Response(
        JSON.stringify({ error: 'Failed to assign ride (it may have already been accepted)' }),
        { status: assignError ? 500 : 409, headers: { 'Content-Type': 'application/json' } }
      )
    }

    // Get passenger phone for SMS notification
    const { data: passengerProfile } = await supabase
      .from('profiles')
      .select('phone_number, first_name')
      .eq('id', ride.passenger_id)
      .single()

    // Notify customer that driver is assigned via SMS
    if (passengerProfile?.phone_number) {
      supabase.functions.invoke('sms-notifications', {
        body: {
          type: 'driver_assigned',
          to: passengerProfile.phone_number,
          data: {
            customer_name: passengerProfile.first_name || 'Customer',
            driver_name: `${selectedDriver.first_name} ${selectedDriver.last_name}`.trim(),
            pickup_address: ride.pickup_address,
            eta: '5-10 min',
          },
        },
      }).then().catch((err) => console.error('Failed to send driver-assigned SMS:', err))
    }

    // Notify customer that driver is assigned via email
    const { data: passengerEmail } = await supabase
      .from('profiles')
      .select('email')
      .eq('id', ride.passenger_id)
      .single()

    if (passengerEmail?.email) {
      supabase.functions.invoke('email-notifications', {
        body: {
          type: 'driver_assigned',
          to: passengerEmail.email,
          data: {
            customer_name: passengerProfile?.first_name || 'Customer',
            driver_name: `${selectedDriver.first_name} ${selectedDriver.last_name}`.trim(),
            pickup_address: ride.pickup_address,
            eta: '5-10 min',
          },
        },
      }).then().catch((err) => console.error('Failed to send driver-assigned email:', err))
    }

    supabase.from('notifications').insert({
      user_id: selectedDriver.user_id,
      type: 'ride_request',
      title: 'New Ride Request',
      body: `Ride from ${ride.pickup_address} to ${ride.dropoff_address}`,
      data: {
        ride_id,
        pickup_address: ride.pickup_address,
        dropoff_address: ride.dropoff_address,
        passenger_name: ride.passenger?.first_name,
        fare_amount: ride.fare_amount,
      },
    }).then().catch((err) => console.error('Failed to insert driver notification:', err))

    return new Response(
      JSON.stringify({
        success: true,
        ride_id,
        driver: {
          user_id: selectedDriver.user_id,
          first_name: selectedDriver.first_name,
          last_name: selectedDriver.last_name,
          rating: selectedDriver.rating,
          distance_meters: selectedDriver.distance_meters,
        },
        message: 'Ride assigned to closest available chauffeur',
      }),
      { headers: { 'Content-Type': 'application/json' } }
    )
  } catch (error) {
    return new Response(
      JSON.stringify({ error: 'Internal server error', details: error instanceof Error ? error.message : String(error) }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    )
  }
})