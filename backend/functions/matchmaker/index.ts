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

function corsHeaders(origin: string) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  }
}

Deno.serve(async (req) => {
  const origin = resolveAllowedOrigin(req)
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
    })

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders(origin) })
  }

  const ip = req.headers.get('x-forwarded-for') || 'unknown'
  if (!checkRateLimit(ip)) {
    return jsonResponse({ error: 'Rate limit exceeded. Try again later.' }, 429)
  }

  const authHeader = req.headers.get('authorization')
  const token = authHeader?.replace(/^Bearer\s+/i, '').trim()
  if (!token) {
    return jsonResponse({ error: 'Authentication required' }, 401)
  }

  let callerId: string | null = null
  const isServiceRole = token === supabaseServiceKey
  if (!isServiceRole) {
    const { data: authData, error: authErr } = await supabase.auth.getUser(token)
    if (authErr || !authData?.user) {
      return jsonResponse({ error: 'Unauthorized' }, 401)
    }
    callerId = authData.user.id
  }

  try {
    const { ride_id, pickup_lat, pickup_lng, radius_meters: raw_radius = 5000 } = await req.json()
    const radius_meters = Math.max(100, Math.min(50000, raw_radius))

    if (!ride_id || !pickup_lat || !pickup_lng) {
      return jsonResponse({ error: 'Missing required fields: ride_id, pickup_lat, pickup_lng' }, 400)
    }

    const { data: rideReq } = await supabase
      .from('ride_requests')
      .select('passenger_id, target_driver_id, pickup_address, dropoff_address, fare_amount, status')
      .eq('id', ride_id)
      .maybeSingle()

    const isRideRequest = !!rideReq
    let ride: {
      passenger_id: string
      driver_id: string | null
      pickup_address: string
      dropoff_address: string
      fare_amount: number | null
    } | null = rideReq
      ? {
          passenger_id: rideReq.passenger_id,
          driver_id: rideReq.target_driver_id ?? null,
          pickup_address: rideReq.pickup_address,
          dropoff_address: rideReq.dropoff_address,
          fare_amount: rideReq.fare_amount,
        }
      : null

    if (!ride) {
      const { data: legacyRide, error: rideError } = await supabase
        .from('rides')
        .select('passenger_id, driver_id, pickup_address, dropoff_address, fare_amount')
        .eq('id', ride_id)
        .maybeSingle()
      if (!rideError && legacyRide) {
        ride = legacyRide
      }
    }

    if (!ride) {
      return jsonResponse({ error: 'Ride not found' }, 404)
    }

    if (!isServiceRole && callerId && ride.passenger_id !== callerId) {
      const { data: callerProfile } = await supabase
        .from('profiles')
        .select('is_super_admin')
        .eq('id', callerId)
        .maybeSingle()
      if (callerProfile?.is_super_admin !== true) {
        return jsonResponse({ error: 'Forbidden' }, 403)
      }
    }

    if (ride.driver_id) {
      return jsonResponse({ error: 'Ride already accepted', driver_id: ride.driver_id }, 409)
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
      return jsonResponse({ error: 'Failed to find chauffeurs', details: driversError }, 500)
    }

    if (!nearbyDrivers || nearbyDrivers.length === 0) {
      return jsonResponse({ error: 'No chauffeurs available nearby', ride_id, retry: true }, 404)
    }

    const selectedDriver = nearbyDrivers[0]

    const { data: driverProfile, error: profileError } = await supabase
      .from('profiles')
      .select('*, driver_details(*)')
      .eq('id', selectedDriver.user_id)
      .single()

    if (profileError || !driverProfile) {
      return jsonResponse({ error: 'Failed to get chauffeur profile' }, 500)
    }

    const { data: driverVehicle, error: vehicleError } = await supabase
      .from('vehicles')
      .select('id')
      .eq('driver_id', selectedDriver.user_id)
      .eq('is_active', true)
      .maybeSingle()

    if (vehicleError || !driverVehicle) {
      return jsonResponse({ error: 'Chauffeur has no active vehicle' }, 400)
    }

    const { data: docsApproved, error: docsError } = await supabase.rpc('driver_documents_approved', {
      driver_uuid: selectedDriver.user_id,
    })

    if (docsError || !docsApproved) {
      return jsonResponse({ error: 'Chauffeur documents not approved' }, 400)
    }

    if (isRideRequest) {
      const { data: assignedReq, error: assignErr } = await supabase
        .from('ride_requests')
        .update({
          target_driver_id: selectedDriver.user_id,
          last_offer_at: new Date().toISOString(),
        })
        .eq('id', ride_id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle()

      if (assignErr || !assignedReq) {
        return jsonResponse(
          { error: 'Failed to offer ride (it may have already been accepted)' },
          assignErr ? 500 : 409
        )
      }
    } else {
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
        return jsonResponse(
          { error: 'Failed to assign ride (it may have already been accepted)' },
          assignError ? 500 : 409
        )
      }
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
        passenger_name: passengerProfile?.first_name,
        fare_amount: ride.fare_amount,
      },
    }).then().catch((err) => console.error('Failed to insert driver notification:', err))

    return jsonResponse({
      success: true,
      ride_id,
      driver: {
        user_id: selectedDriver.user_id,
        first_name: selectedDriver.first_name,
        last_name: selectedDriver.last_name,
        rating: selectedDriver.rating,
        distance_meters: selectedDriver.distance_meters,
      },
      message: isRideRequest
        ? 'Ride offered to closest available chauffeur'
        : 'Ride assigned to closest available chauffeur',
    })
  } catch (error) {
    return jsonResponse(
      { error: 'Internal server error', details: error instanceof Error ? error.message : String(error) },
      500
    )
  }
})