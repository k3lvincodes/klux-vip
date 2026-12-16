import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import Stripe from 'https://esm.sh/stripe@17.6.0?target=deno'

const supabaseUrl = Deno.env.get('SUPABASE_URL')
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
const stripeSecretKey = Deno.env.get('STRIPE_SECRET_KEY')

if (!supabaseUrl) throw new Error('Missing SUPABASE_URL environment variable')
if (!supabaseServiceKey) throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY environment variable')

const supabase = createClient(supabaseUrl, supabaseServiceKey)
const stripe = stripeSecretKey ? new Stripe(stripeSecretKey, { apiVersion: '2023-10-16' }) : null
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

function corsHeaders(origin: string) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  }
}

function jsonResponseWithOrigin(body: unknown, status = 200, origin = '*') {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
  })
}

function generateBookingConfirmation(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  let result = ''
  for (let i = 0; i < 6; i++) {
    const arr = new Uint8Array(1)
    crypto.getRandomValues(arr)
    result += chars.charAt(arr[0] % chars.length)
  }
  return result
}

function generateInvoiceNumber(): string {
  const now = new Date()
  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  const arr = new Uint8Array(2)
  crypto.getRandomValues(arr)
  const rand = (arr[0] << 8) | arr[1]
  const seq = String(rand % 9999).padStart(4, '0')
  return `KLX-${yyyy}${mm}${dd}-${seq}`
}

function calculateDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return R * c
}

Deno.serve(async (req) => {
  const origin = resolveAllowedOrigin(req)
  const jsonResponse = (body: unknown, status = 200) => jsonResponseWithOrigin(body, status, origin)
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders(origin) })
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405)
  }

  try {
    const authHeader = req.headers.get('authorization')
    let passengerId: string | null = null

    if (authHeader) {
      const { data: user, error: authError } = await supabase.auth.getUser(
        authHeader.replace('Bearer ', '')
      )
      if (!authError && user?.user) {
        passengerId = user.user.id
      }
    }

    const body = await req.json()

    const {
      pickup_address,
      dropoff_address,
      pickup_lat,
      pickup_lng,
      dropoff_lat,
      dropoff_lng,
      date,
      time,
      vehicle_type,
      passengers,
      contact_name,
      contact_email,
      contact_phone,
      fare_amount,
      tip_amount = 0,
      payment_method_id,
      country_code = 'US',
    } = body

    if (
      !pickup_address ||
      !dropoff_address ||
      pickup_lat == null ||
      pickup_lng == null ||
      dropoff_lat == null ||
      dropoff_lng == null ||
      !date ||
      !time ||
      !vehicle_type ||
      !passengers ||
      !contact_name ||
      !contact_email ||
      !contact_phone ||
      fare_amount == null
    ) {
      return jsonResponse({ error: 'Missing required fields' }, 400)
    }

    if (!Number.isFinite(fare_amount) || fare_amount < 0) {
      return jsonResponse({ error: 'Invalid fare_amount' }, 400)
    }

    if (!Number.isFinite(tip_amount) || tip_amount < 0) {
      return jsonResponse({ error: 'Invalid tip_amount' }, 400)
    }

    const { data: minTipSetting } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', 'min_tip_percentage')
      .maybeSingle()

    const minTipPct = Math.max(0, Math.min(100, Number(minTipSetting?.value ?? 0) || 0))
    if (minTipPct > 0 && fare_amount > 0) {
      const minTipAmount = Math.floor(fare_amount * minTipPct) / 100
      if (tip_amount + 0.01 < minTipAmount) {
        return jsonResponse({ error: `Minimum tip of ${minTipPct}% is required` }, 400)
      }
    }

    if (!Number.isFinite(pickup_lat) || !Number.isFinite(pickup_lng) || !Number.isFinite(dropoff_lat) || !Number.isFinite(dropoff_lng)) {
      return jsonResponse({ error: 'Invalid coordinates: all lat/lng values must be finite numbers' }, 400)
    }

    if (!stripe) {
      return jsonResponse({ error: 'Payment processing not configured' }, 500)
    }

    const { data: fareRows } = await supabase
      .from('fare_rates')
      .select('base_fare, per_km_rate, vehicle_category')
      .eq('country_code', country_code)
      .is('state_or_region', null)

    const matchedRate =
      (fareRows || []).find((r) => r.vehicle_category === vehicle_type) ||
      (fareRows || []).find((r) => !r.vehicle_category || r.vehicle_category === 'Default') ||
      (fareRows || [])[0]

    if (matchedRate) {
      const distanceKm = calculateDistanceKm(pickup_lat, pickup_lng, dropoff_lat, dropoff_lng)
      const expectedFare =
        Number(matchedRate.base_fare) +
        distanceKm * Number(matchedRate.per_km_rate)
      const tolerance = Math.max(expectedFare * 0.25, 25)

      if (Math.abs(fare_amount - expectedFare) > tolerance) {
        return jsonResponse(
          {
            error: 'Fare amount does not match expected fare',
            expected: Math.round(expectedFare * 100) / 100,
            submitted: fare_amount,
          },
          400
        )
      }
    }

    if (!passengerId) {
      return jsonResponse({ error: 'Authentication required to create a ride booking' }, 401)
    }

    const scheduledTime = `${date}T${time}:00Z`
    const totalAmount = fare_amount + tip_amount
    const noteParts = [
      `Vehicle: ${vehicle_type}`,
      passengers ? `Passengers: ${passengers}` : null,
      tip_amount > 0 ? `Tip: $${tip_amount.toFixed(2)}` : null,
      contact_name ? `Contact: ${contact_name}` : null,
    ].filter(Boolean)

    const { data: ride, error: rideError } = await supabase
      .from('rides')
      .insert({
        passenger_id: passengerId,
        pickup_location: `SRID=4326;POINT(${pickup_lng} ${pickup_lat})`,
        pickup_address,
        dropoff_address,
        dropoff_location: `SRID=4326;POINT(${dropoff_lng} ${dropoff_lat})`,
        fare_amount: totalAmount,
        tip_amount,
        status: 'requested',
        type: 'scheduled',
        scheduled_time: scheduledTime,
        passenger_note: noteParts.join(' | '),
      })
      .select('id')
      .single()

    if (rideError || !ride) {
      return jsonResponse({ error: 'Failed to create booking' }, 500)
    }

    const rideId = ride.id
    const invoiceNumber = generateInvoiceNumber()
    const bookingConfirmation = generateBookingConfirmation()

    const paymentIntentData: Stripe.PaymentIntentCreateParams = {
      amount: Math.round(totalAmount * 100),
      currency: 'usd',
      capture_method: 'manual',
      metadata: {
        ride_id: rideId,
        contact_email,
        contact_name,
        vehicle_type,
        pickup_address,
        dropoff_address,
        total_amount: String(totalAmount),
        invoice_number: invoiceNumber,
      },
    }

    if (payment_method_id) {
      paymentIntentData.payment_method = payment_method_id
      paymentIntentData.confirm = true
    }

    const idempotencyKey = `booking_${rideId}`
    const paymentIntent = await stripe.paymentIntents.create(paymentIntentData, {
      idempotencyKey,
    })

    let txStatus: string
    if (paymentIntent.status === 'requires_action') {
      txStatus = 'requires_action'
    } else if (paymentIntent.status === 'requires_capture') {
      txStatus = 'authorized'
    } else if (paymentIntent.status === 'succeeded') {
      txStatus = 'completed'
    } else {
      txStatus = 'pending'
    }

    const { error: txErr } = await supabase.from('transactions').insert({
      ride_id: rideId,
      user_id: passengerId,
      payer_id: passengerId,
      amount: totalAmount,
      type: 'ride_payment',
      status: txStatus,
      stripe_payment_intent_id: paymentIntent.id,
    })
    if (txErr) {
      return jsonResponse({ error: 'Failed to record booking transaction' }, 500)
    }

    const { error: invErr } = await supabase.from('invoices').insert({
      ride_id: rideId,
      user_id: passengerId,
      invoice_number: invoiceNumber,
      booking_confirmation: bookingConfirmation,
      base_fare: fare_amount,
      tip_amount,
      total_amount: totalAmount,
      pickup_address,
      dropoff_address,
      payment_status: txStatus === 'completed' ? 'paid' : 'pending',
    })
    if (invErr) {
      return jsonResponse({ error: 'Failed to create booking invoice' }, 500)
    }

    // Send booking confirmation email to customer
    supabase.functions.invoke('email-notifications', {
      body: {
        type: 'booking_confirmation',
        to: contact_email,
        data: {
          customer_name: contact_name,
          booking_confirmation: bookingConfirmation,
          pickup_address,
          dropoff_address,
          vehicle_type,
          trip_date: date,
          trip_time: time,
          fare_amount,
          tip_amount,
          total_amount: totalAmount,
        },
      },
    }).then().catch(() => {})

    // Send booking confirmation SMS to customer
    if (contact_phone) {
      supabase.functions.invoke('sms-notifications', {
        body: {
          type: 'booking_confirmation',
          to: contact_phone,
          data: {
            customer_name: contact_name,
            booking_confirmation: bookingConfirmation,
            pickup_address,
            dropoff_address,
            vehicle_type,
            trip_date: date,
            trip_time: time,
            total_amount: totalAmount,
          },
        },
      }).then().catch(() => {})
    }

    // Send payment receipt email
    if (txStatus === 'authorized' || txStatus === 'completed') {
      supabase.functions.invoke('email-notifications', {
        body: {
          type: 'payment_receipt',
          to: contact_email,
          data: {
            customer_name: contact_name,
            invoice_number: invoiceNumber,
            booking_confirmation: bookingConfirmation,
            pickup_address,
            dropoff_address,
            vehicle_type,
            trip_date: date,
            trip_time: time,
            fare_amount,
            tip_amount,
            total_amount: totalAmount,
            payment_method_last4: '****',
          },
        },
      }).then().catch(() => {})
    }

    // Send payment receipt SMS
    if ((txStatus === 'authorized' || txStatus === 'completed') && contact_phone) {
      supabase.functions.invoke('sms-notifications', {
        body: {
          type: 'payment_receipt',
          to: contact_phone,
          data: {
            invoice_number: invoiceNumber,
            pickup_address,
            dropoff_address,
            total_amount: totalAmount,
          },
        },
      }).then().catch(() => {})
    }

    const { data: adminProfiles } = await supabase
      .from('profiles')
      .select('id, email')
      .eq('is_super_admin', true)
      .limit(5)

    if (adminProfiles && adminProfiles.length > 0) {
      for (const admin of adminProfiles) {
        supabase
          .from('notifications')
          .insert({
            user_id: admin.id,
            type: 'ride_request',
            title: 'New Website Booking',
            body: `New booking from ${contact_name}: ${pickup_address} to ${dropoff_address}`,
            data: {
              ride_id: rideId,
              booking_confirmation: bookingConfirmation,
              invoice_number: invoiceNumber,
              contact_name,
              contact_email,
              vehicle_type,
              total_amount: String(totalAmount),
              scheduled_time: scheduledTime,
            },
            status: 'pending',
            delivery_status: 'pending',
          })
          .then()
          .catch(() => {})
      }

      for (const admin of adminProfiles) {
        if (admin.email) {
          supabase.functions.invoke('email-notifications', {
            body: {
              type: 'admin_new_booking',
              to: admin.email,
              data: {
                contact_name,
                contact_email,
                contact_phone,
                vehicle_type,
                total_amount: totalAmount,
                scheduled_time: scheduledTime,
                booking_confirmation: bookingConfirmation,
                pickup_address,
                dropoff_address,
              },
            },
          }).then().catch(() => {})
        }
      }
    }

    return jsonResponse({
      ride_id: rideId,
      client_secret: paymentIntent.client_secret,
      invoice_number: invoiceNumber,
      booking_confirmation: bookingConfirmation,
      total_amount: totalAmount,
      payment_status: paymentIntent.status,
    })
  } catch {
    return jsonResponse({ error: 'Booking creation failed' }, 500)
  }
})
