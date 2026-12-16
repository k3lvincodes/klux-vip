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
    'Access-Control-Allow-Methods': 'POST, GET',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  }
}

function jsonResponseWithOrigin(body: unknown, status = 200, origin = '*') {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
  })
}

Deno.serve(async (req) => {
  const origin = resolveAllowedOrigin(req)
  const jsonResponse = (body: unknown, status = 200) => jsonResponseWithOrigin(body, status, origin)
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders(origin) })
  }

  try {
    const authHeader = req.headers.get('authorization')
    let callerId: string | null = null
    if (authHeader) {
      const { data: user, error: authError } = await supabase.auth.getUser(
        authHeader.replace('Bearer ', ''),
      )
      if (!authError && user?.user) {
        callerId = user.user.id
      }
    }

    const { action, data } = await req.json()

    if (!stripe) {
      return jsonResponse({ error: 'Stripe not configured' }, 500)
    }

    switch (action) {
      case 'create-setup-intent': {
        const { customer_id, user_id, payment_method_id } = data

        if (!user_id || !payment_method_id || !customer_id) {
          return jsonResponse({ error: 'Missing required fields' }, 400)
        }

        if (!callerId) {
          return jsonResponse({ error: 'Authentication required' }, 401)
        }

        if (callerId !== user_id) {
          return jsonResponse({ error: 'Unauthorized' }, 403)
        }

        const { data: callerProfile } = await supabase
          .from('profiles')
          .select('stripe_customer_id')
          .eq('id', callerId)
          .maybeSingle()

        if (callerProfile?.stripe_customer_id) {
          if (callerProfile.stripe_customer_id !== customer_id) {
            return jsonResponse({ error: 'Invalid customer_id' }, 403)
          }
        } else {
          const customer = await stripe.customers.retrieve(customer_id)
          if (
            !customer ||
            ('deleted' in customer && customer.deleted) ||
            (customer.metadata?.user_id !== callerId && customer.metadata?.supabase_user_id !== callerId)
          ) {
            return jsonResponse({ error: 'Invalid customer_id' }, 403)
          }
        }

        const [paymentMethod, setupIntent] = await Promise.all([
          stripe.paymentMethods.retrieve(payment_method_id),
          stripe.setupIntents.create({
            payment_method: payment_method_id,
            customer: customer_id,
            metadata: { user_id },
          }),
        ])

        const last4 = paymentMethod?.card?.last4 ?? payment_method_id.slice(-4)

        const { error: pmInsertErr } = await supabase.from('payment_methods').insert({
          user_id,
          provider_token: payment_method_id,
          stripe_pm_id: payment_method_id,
          type: 'card',
          last4,
        })
        if (pmInsertErr) {
          return jsonResponse({ error: 'Failed to save payment method' }, 500)
        }

        return jsonResponse({ setup_intent: setupIntent.client_secret })
      }

      case 'process-ride-payment': {
        const { ride_id, user_id, amount, payment_method_id, quote_id } = data

        if (!ride_id || !user_id || !amount) {
          return jsonResponse({ error: 'Missing required fields' }, 400)
        }

        if (!Number.isFinite(amount) || amount <= 0) {
          return jsonResponse({ error: 'Invalid amount' }, 400)
        }

        if (!callerId) {
          return jsonResponse({ error: 'Authentication required' }, 401)
        }

        if (callerId !== user_id) {
          return jsonResponse({ error: 'Unauthorized' }, 403)
        }

        let { data: ride, error: rideError } = await supabase
          .from('rides')
          .select('status, fare_amount, passenger_id')
          .eq('id', ride_id)
          .maybeSingle()

        let isPendingBusQuote = false
        if (!ride) {
          const { data: reqRide, error: reqErr } = await supabase
            .from('ride_requests')
            .select('status, fare_amount, passenger_id, vehicle_category')
            .eq('id', ride_id)
            .maybeSingle()
          ride = reqRide
          rideError = reqErr
          isPendingBusQuote = reqRide?.vehicle_category === 'Buses' && Number(reqRide?.fare_amount ?? 0) === 0
        }

        if (rideError || !ride) {
          return jsonResponse({ error: 'Ride not found' }, 404)
        }

        if (ride.passenger_id !== callerId) {
          return jsonResponse({ error: 'Unauthorized' }, 403)
        }

        let expectedAmount: number | null = ride.fare_amount != null ? Number(ride.fare_amount) : null
        if (isPendingBusQuote && quote_id) {
          const { data: busQuote } = await supabase
            .from('bus_quotes')
            .select('quoted_amount, status, ride_request_id')
            .eq('id', quote_id)
            .maybeSingle()
          if (!busQuote || busQuote.ride_request_id !== ride_id || busQuote.status !== 'pending') {
            return jsonResponse({ error: 'Bus quote not found or no longer pending' }, 400)
          }
          expectedAmount = Number(busQuote.quoted_amount)
        }

        const authoritativeAmount = expectedAmount != null && expectedAmount > 0 ? expectedAmount : Number(amount)
        if (!Number.isFinite(authoritativeAmount) || authoritativeAmount <= 0) {
          return jsonResponse({ error: 'Invalid ride fare amount' }, 400)
        }

        if (expectedAmount != null && expectedAmount > 0 && Math.round(amount * 100) !== Math.round(authoritativeAmount * 100)) {
          return jsonResponse({ error: 'Amount mismatch' }, 400)
        }

        let pmId = payment_method_id

        const idempotencyKey =
          typeof data.idempotency_key === 'string' && data.idempotency_key.trim().length > 0
            ? data.idempotency_key.trim()
            : `ride_auth_${ride_id}_${Math.round(authoritativeAmount * 100)}_${(data.currency || 'usd').toLowerCase()}_${pmId || 'sheet'}_${quote_id || 'std'}_${Math.floor(Date.now() / 30000)}`

        const currency = (data.currency || 'usd').toLowerCase()

        // If a specific saved card is selected, confirm directly
        if (pmId) {
          const paymentIntent = await stripe.paymentIntents.create({
            amount: Math.round(authoritativeAmount * 100),
            currency,
            payment_method: pmId,
            confirm: true,
            capture_method: 'manual',
            metadata: { ride_id, user_id },
          }, { idempotencyKey })

          if (paymentIntent.status === 'requires_action') {
            const { error: txErr } = await supabase.from('transactions').insert({
              ride_id,
              user_id,
              payer_id: user_id,
              amount: authoritativeAmount,
              type: 'ride_payment',
              status: 'requires_action',
              stripe_payment_intent_id: paymentIntent.id,
            })
            if (txErr) {
              return jsonResponse({ error: 'Failed to record payment transaction' }, 500)
            }

            return jsonResponse({
              success: false,
              requires_action: true,
              payment_intent_client_secret: paymentIntent.client_secret,
              status: paymentIntent.status,
            })
          }

          const txStatus = paymentIntent.status === 'requires_capture' ? 'authorized' : 'pending'
          const { error: txErr } = await supabase.from('transactions').insert({
            ride_id,
            user_id,
            payer_id: user_id,
            amount: authoritativeAmount,
            type: 'ride_payment',
            status: txStatus,
            stripe_payment_intent_id: paymentIntent.id,
          })
          if (txErr) {
            return jsonResponse({ error: 'Failed to record payment transaction' }, 500)
          }

          return jsonResponse({
            success: txStatus === 'authorized',
            payment_intent: paymentIntent.client_secret,
            status: paymentIntent.status,
          })
        }

        // If paying via Apple Pay, Google Pay, PayPal or new card:
        // Create PaymentIntent with automatic payment methods for Stripe PaymentSheet
        const paymentIntent = await stripe.paymentIntents.create({
          amount: Math.round(authoritativeAmount * 100),
          currency,
          capture_method: 'manual',
          automatic_payment_methods: { enabled: true },
          metadata: { ride_id, user_id, method: data.payment_method_type || 'digital_wallet' },
        }, { idempotencyKey })

        const { error: sheetTxErr } = await supabase.from('transactions').insert({
          ride_id,
          user_id,
          payer_id: user_id,
          amount: authoritativeAmount,
          type: 'ride_payment',
          status: 'pending',
          stripe_payment_intent_id: paymentIntent.id,
        })
        if (sheetTxErr) {
          return jsonResponse({ error: 'Failed to record payment transaction' }, 500)
        }

        return jsonResponse({
          success: true,
          requires_payment_sheet: true,
          payment_intent_client_secret: paymentIntent.client_secret,
          status: paymentIntent.status,
        })
      }

      case 'capture-ride-payment': {
        const { ride_id } = data

        if (!ride_id) {
          return jsonResponse({ error: 'Missing ride_id' }, 400)
        }

        if (!callerId) {
          return jsonResponse({ error: 'Authentication required' }, 401)
        }

        const [{ data: ride }, { data: callerProfile }] = await Promise.all([
          supabase.from('rides').select('driver_id').eq('id', ride_id).maybeSingle(),
          supabase.from('profiles').select('is_super_admin').eq('id', callerId).maybeSingle(),
        ])

        const isAdmin = callerProfile?.is_super_admin === true
        if (!isAdmin && ride?.driver_id !== callerId) {
          return jsonResponse({ error: 'Unauthorized' }, 403)
        }

        const { data: tx } = await supabase
          .from('transactions')
          .select('id, stripe_payment_intent_id, status, amount')
          .eq('ride_id', ride_id)
          .eq('type', 'ride_payment')
          .order('created_at', { ascending: false })
          .limit(1)
          .single()

        if (!tx || !tx.stripe_payment_intent_id) {
          return jsonResponse({ error: 'No authorized payment found' }, 404)
        }

        if (tx.status !== 'authorized') {
          return jsonResponse({ error: `Payment is not in authorized state (${tx.status})` }, 400)
        }

        const captured = await stripe.paymentIntents.capture(tx.stripe_payment_intent_id)

        if (captured.status === 'succeeded') {
          await supabase
            .from('transactions')
            .update({ status: 'completed' })
            .eq('id', tx.id)

          return jsonResponse({ success: true, status: 'completed' })
        }

        return jsonResponse({ success: false, status: captured.status }, 400)
      }

      case 'cancel-ride-payment': {
        const { ride_id } = data

        if (!ride_id) {
          return jsonResponse({ error: 'Missing ride_id' }, 400)
        }

        if (!callerId) {
          return jsonResponse({ error: 'Authentication required' }, 401)
        }

        const [{ data: rideRow }, { data: reqRow }, { data: callerProfile }] = await Promise.all([
          supabase.from('rides').select('passenger_id, driver_id').eq('id', ride_id).maybeSingle(),
          supabase.from('ride_requests').select('passenger_id, target_driver_id').eq('id', ride_id).maybeSingle(),
          supabase.from('profiles').select('is_super_admin').eq('id', callerId).maybeSingle(),
        ])

        const ownerPassengerId = rideRow?.passenger_id ?? reqRow?.passenger_id
        const ownerDriverId = rideRow?.driver_id ?? reqRow?.target_driver_id
        const isAdmin = callerProfile?.is_super_admin === true
        if (!isAdmin && ownerPassengerId !== callerId && ownerDriverId !== callerId) {
          return jsonResponse({ error: 'Unauthorized' }, 403)
        }

        const { data: tx } = await supabase
          .from('transactions')
          .select('id, stripe_payment_intent_id, status')
          .eq('ride_id', ride_id)
          .eq('type', 'ride_payment')
          .order('created_at', { ascending: false })
          .limit(1)
          .single()

        if (!tx || !tx.stripe_payment_intent_id) {
          return jsonResponse({ error: 'No payment found' }, 404)
        }

        if (!['authorized', 'pending', 'requires_action'].includes(tx.status)) {
          return jsonResponse({ error: `Payment cannot be cancelled in state ${tx.status}` }, 400)
        }

        await stripe.paymentIntents.cancel(tx.stripe_payment_intent_id)

        await supabase
          .from('transactions')
          .update({ status: 'cancelled' })
          .eq('id', tx.id)

        return jsonResponse({ success: true, status: 'cancelled' })
      }

      case 'payout-driver': {
        const { driver_id, ride_id, stripe_connect_id } = data

        if (!driver_id || !ride_id || !stripe_connect_id) {
          return jsonResponse({ error: 'Missing required fields' }, 400)
        }

        if (!callerId) {
          return jsonResponse({ error: 'Authentication required' }, 401)
        }

        const { data: callerProfile } = await supabase
          .from('profiles')
          .select('is_super_admin')
          .eq('id', callerId)
          .maybeSingle()

        const isAdmin = callerProfile?.is_super_admin === true
        if (!isAdmin && callerId !== driver_id) {
          return jsonResponse({ error: 'Unauthorized' }, 403)
        }

        const [{ data: driverProfile }, { data: ride }, { data: paidTx }, { data: existingPayout }] = await Promise.all([
          supabase.from('profiles').select('stripe_connect_id').eq('id', driver_id).single(),
          supabase.from('rides').select('driver_id, status, fare_amount, is_bus_quote, platform_fee_rate, platform_fee_amount').eq('id', ride_id).single(),
          supabase
            .from('transactions')
            .select('amount, status')
            .eq('ride_id', ride_id)
            .eq('type', 'ride_payment')
            .eq('status', 'completed')
            .maybeSingle(),
          supabase
            .from('transactions')
            .select('id')
            .eq('ride_id', ride_id)
            .eq('type', 'withdrawal')
            .maybeSingle(),
        ])

        if (!driverProfile || driverProfile.stripe_connect_id !== stripe_connect_id) {
          return jsonResponse({ error: 'Invalid stripe connect account' }, 403)
        }

        if (!ride || ride.driver_id !== driver_id || ride.status !== 'completed') {
          return jsonResponse({ error: 'Ride must be completed and assigned to this driver' }, 400)
        }

        if (!paidTx) {
          return jsonResponse({ error: 'Ride payment has not been captured' }, 400)
        }

        if (existingPayout) {
          return jsonResponse({ error: 'Payout already processed for this ride' }, 409)
        }

        const grossAmount = Number(paidTx.amount ?? ride.fare_amount ?? 0)
        const feeRate = ride.is_bus_quote ? 0.30 : Number(ride.platform_fee_rate ?? 0)
        const platformFee = ride.platform_fee_amount
          ? Number(ride.platform_fee_amount)
          : Math.round(grossAmount * feeRate * 100) / 100
        const payoutAmount = Math.round((grossAmount - platformFee) * 100) / 100
        if (!Number.isFinite(payoutAmount) || payoutAmount <= 0) {
          return jsonResponse({ error: 'Invalid payout amount' }, 400)
        }

        const idempotencyKey = `payout_${ride_id}`
        const transfer = await stripe.transfers.create({
          amount: Math.round(payoutAmount * 100),
          currency: 'usd',
          destination: stripe_connect_id,
          metadata: {
            ride_id,
            driver_id,
            gross_amount: String(grossAmount),
            platform_fee: String(platformFee),
          },
        }, { idempotencyKey })

        await supabase.from('transactions').insert({
          ride_id,
          user_id: driver_id,
          payee_id: driver_id,
          amount: payoutAmount,
          type: 'withdrawal',
          status: 'completed',
          stripe_transfer_id: transfer.id,
        })

        return jsonResponse({
          success: true,
          transfer_id: transfer.id,
        })
      }

      default:
        return jsonResponse({ error: 'Invalid action' }, 400)
    }
  } catch (error) {
    return jsonResponse({ error: 'Payment processing failed' }, 500)
  }
})