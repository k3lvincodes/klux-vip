import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const supabaseUrl = Deno.env.get('SUPABASE_URL')
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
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

if (!supabaseUrl) throw new Error('Missing SUPABASE_URL environment variable')
if (!supabaseServiceKey) throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY environment variable')

const supabase = createClient(supabaseUrl, supabaseServiceKey)

interface BookingConfirmationPayload {
  // Direct invocation fields
  ride_request_id?: string
  vehicle_type?: string
  tip_amount?: number
  fare_amount?: number
  // Supabase Database Webhook fields
  type?: string
  table?: string
  record?: {
    id?: string
    passenger_id?: string
    pickup_address?: string
    dropoff_address?: string
    fare_amount?: number
    scheduled_time?: string | null
    created_at?: string
    passenger_note?: string | null
  }
}

function parseVehicleTypeFromNote(note?: string | null): string {
  if (!note) return 'VIP Chauffeur'
  const match = note.match(/Fleet Category:\s*([^|\n]+)/i)
  return match?.[1]?.trim() || 'VIP Chauffeur'
}

function parseTipFromNote(note?: string | null): number {
  if (!note) return 0
  const match = note.match(/Gratuity:\s*[^0-9]*([0-9]+(?:\.[0-9]+)?)/i)
  if (!match?.[1]) return 0
  const parsed = Number(match[1])
  return Number.isFinite(parsed) ? parsed : 0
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

  try {
    const authHeader = req.headers.get('authorization')
    const token = authHeader?.replace(/^Bearer\s+/i, '').trim()
    if (!token) {
      return new Response(
        JSON.stringify({ error: 'Authentication required' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      )
    }

    const isServiceRole = token === supabaseServiceKey
    let callerId: string | null = null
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

    const payload = (await req.json()) as BookingConfirmationPayload
    const rideRequestId = payload.ride_request_id || payload.record?.id

    if (!rideRequestId) {
      return new Response(
        JSON.stringify({ error: 'Missing ride_request_id' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )
    }

    if (!isServiceRole && callerId) {
      const [{ data: reqRow }, { data: callerProfile }] = await Promise.all([
        supabase.from('ride_requests').select('passenger_id').eq('id', rideRequestId).maybeSingle(),
        supabase.from('profiles').select('is_super_admin').eq('id', callerId).maybeSingle(),
      ])
      if (reqRow && reqRow.passenger_id !== callerId && callerProfile?.is_super_admin !== true) {
        return new Response(
          JSON.stringify({ error: 'Forbidden' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      }
    }

    // Atomically claim confirmation_sent_at to guarantee idempotency across
    // both Supabase Database Webhooks and direct client calls.
    const { data: claimedRequest, error: claimError } = await supabase
      .from('ride_requests')
      .update({ confirmation_sent_at: new Date().toISOString() })
      .eq('id', rideRequestId)
      .is('confirmation_sent_at', null)
      .select('id, passenger_id, pickup_address, dropoff_address, fare_amount, scheduled_time, created_at, passenger_note')
      .maybeSingle()

    if (claimError) {
      throw claimError
    }

    if (!claimedRequest) {
      return new Response(
        JSON.stringify({ success: true, skipped: true, reason: 'Already sent or request not found' }),
        { headers: { 'Content-Type': 'application/json' } }
      )
    }

    const passengerId = claimedRequest.passenger_id as string
    const { data: profile } = await supabase
      .from('profiles')
      .select('email, phone_number, first_name, last_name, sms_notifications_enabled')
      .eq('id', passengerId)
      .maybeSingle()

    let contactEmail = (profile?.email as string | null)?.trim() || ''
    if (!contactEmail) {
      const { data: authData } = await supabase.auth.admin.getUserById(passengerId)
      contactEmail = authData?.user?.email?.trim() || ''
    }

    const contactPhone = (profile?.phone_number as string | null)?.trim() || ''
    const smsEnabled = profile?.sms_notifications_enabled !== false
    const customerName =
      [profile?.first_name, profile?.last_name].filter(Boolean).join(' ').trim() ||
      'Valued Guest'

    const totalAmount = Number(claimedRequest.fare_amount ?? payload.fare_amount ?? 0)
    const tipAmount =
      typeof payload.tip_amount === 'number'
        ? payload.tip_amount
        : parseTipFromNote(claimedRequest.passenger_note)
    const baseFareAmount = Math.max(0, totalAmount - tipAmount)

    const vehicleType =
      payload.vehicle_type?.trim() ||
      parseVehicleTypeFromNote(claimedRequest.passenger_note)

    const tripDateObj = new Date(
      claimedRequest.scheduled_time || claimedRequest.created_at || Date.now()
    )
    const tripDate = tripDateObj.toISOString().slice(0, 10)
    const tripTime = tripDateObj.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    })

    const bookingCode = `BK-${rideRequestId.replace(/-/g, '').slice(0, 8).toUpperCase()}`

    const tasks: Promise<{ channel: string; ok: boolean }>[] = []

    // 1. Email confirmation is mandatory (always sent when email exists)
    if (contactEmail) {
      tasks.push(
        supabase.functions
          .invoke('email-notifications', {
            body: {
              type: 'booking_confirmation',
              to: contactEmail,
              data: {
                customer_name: customerName,
                booking_confirmation: bookingCode,
                pickup_address: claimedRequest.pickup_address || 'Pickup Location',
                dropoff_address: claimedRequest.dropoff_address || 'Destination',
                vehicle_type: vehicleType,
                trip_date: tripDate,
                trip_time: tripTime,
                fare_amount: baseFareAmount,
                tip_amount: tipAmount,
                total_amount: totalAmount,
              },
            },
          })
          .then(({ error }) => ({ channel: 'email', ok: !error }))
          .catch(() => ({ channel: 'email', ok: false }))
      )
    }

    // 2. SMS confirmation sent when enabled in Notification Settings and phone exists
    if (smsEnabled && contactPhone) {
      tasks.push(
        supabase.functions
          .invoke('sms-notifications', {
            body: {
              type: 'booking_confirmation',
              to: contactPhone,
              data: {
                customer_name: customerName,
                booking_confirmation: bookingCode,
                pickup_address: claimedRequest.pickup_address || 'Pickup Location',
                dropoff_address: claimedRequest.dropoff_address || 'Destination',
                vehicle_type: vehicleType,
                trip_date: tripDate,
                trip_time: tripTime,
                total_amount: totalAmount,
              },
            },
          })
          .then(({ error }) => ({ channel: 'sms', ok: !error }))
          .catch(() => ({ channel: 'sms', ok: false }))
      )
    }

    const results = await Promise.all(tasks)

    if (results.length > 0 && !results.some((r) => r.ok)) {
      await supabase
        .from('ride_requests')
        .update({ confirmation_sent_at: null })
        .eq('id', rideRequestId)
    }

    return new Response(
      JSON.stringify({
        success: true,
        ride_request_id: rideRequestId,
        booking_confirmation: bookingCode,
        results,
      }),
      { headers: { 'Content-Type': 'application/json' } }
    )
  } catch (error) {
    return new Response(
      JSON.stringify({
        error: 'Booking confirmation failed',
        details: error instanceof Error ? error.message : String(error),
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    )
  }
})
