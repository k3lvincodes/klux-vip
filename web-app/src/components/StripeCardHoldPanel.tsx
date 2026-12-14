import { forwardRef, useImperativeHandle, useMemo } from 'react';
import { loadStripe, type StripeCardElementChangeEvent } from '@stripe/stripe-js';
import { CardElement, Elements, useElements, useStripe } from '@stripe/react-stripe-js';
import { CreditCard, Lock } from 'lucide-react';

const publishableKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY || '';
const stripePromise = publishableKey ? loadStripe(publishableKey) : null;

export interface StripeCardHoldHandle {
  confirmCardHold: (
    clientSecret: string,
    billingEmail?: string,
    billingName?: string
  ) => Promise<{ ok: boolean; error?: string; paymentIntentId?: string }>;
}

interface InnerProps {
  onCardChange: (complete: boolean, error?: string) => void;
}

const CardHoldInner = forwardRef<StripeCardHoldHandle, InnerProps>(({ onCardChange }, ref) => {
  const stripe = useStripe();
  const elements = useElements();

  useImperativeHandle(
    ref,
    () => ({
      async confirmCardHold(clientSecret: string, billingEmail?: string, billingName?: string) {
        if (!stripe || !elements) {
          return { ok: false, error: 'Stripe is still loading. Please try again.' };
        }
        const card = elements.getElement(CardElement);
        if (!card) {
          return { ok: false, error: 'Card input is not ready.' };
        }

        const { error, paymentIntent } = await stripe.confirmCardPayment(clientSecret, {
          payment_method: {
            card,
            billing_details: {
              email: billingEmail || undefined,
              name: billingName || undefined,
            },
          },
        });

        if (error) {
          return { ok: false, error: error.message || 'Card authorization failed.' };
        }

        if (
          paymentIntent &&
          (paymentIntent.status === 'requires_capture' || paymentIntent.status === 'succeeded')
        ) {
          return { ok: true, paymentIntentId: paymentIntent.id };
        }

        return {
          ok: false,
          error: `Unexpected payment status: ${paymentIntent?.status || 'unknown'}`,
        };
      },
    }),
    [stripe, elements]
  );

  const handleChange = (e: StripeCardElementChangeEvent) => {
    onCardChange(e.complete, e.error?.message);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 500 }}>
          <CreditCard size={17} style={{ color: 'var(--kw-gold)' }} />
          <span>Payment Card (Authorization Hold)</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: 'var(--kw-text-muted)' }}>
          <Lock size={12} />
          <span>Secured by Stripe</span>
        </div>
      </div>

      <div
        style={{
          padding: '12px 14px',
          borderRadius: 12,
          background: 'var(--kw-surface-elevated)',
          border: '1px solid var(--kw-border)',
        }}
      >
        <CardElement
          onChange={handleChange}
          options={{
            hidePostalCode: false,
            style: {
              base: {
                color: '#FFFFFF',
                fontFamily: 'Inter, system-ui, sans-serif',
                fontSize: '14px',
                '::placeholder': {
                  color: '#8E929B',
                },
                iconColor: '#F4C522',
              },
              invalid: {
                color: '#EF4444',
                iconColor: '#EF4444',
              },
            },
          }}
        />
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--kw-text-muted)' }}>
        A temporary hold is placed now and captured only after your chauffeur completes the ride.
      </div>
    </div>
  );
});

CardHoldInner.displayName = 'CardHoldInner';

interface StripeCardHoldPanelProps {
  onCardChange: (complete: boolean, error?: string) => void;
}

const StripeCardHoldPanel = forwardRef<StripeCardHoldHandle, StripeCardHoldPanelProps>(
  ({ onCardChange }, ref) => {
    const options = useMemo(() => ({ appearance: { theme: 'night' as const } }), []);

    if (!stripePromise) {
      return (
        <div style={{ fontSize: 13, color: 'var(--kw-error)' }}>
          Stripe is not configured (`VITE_STRIPE_PUBLISHABLE_KEY` is missing).
        </div>
      );
    }

    return (
      <Elements stripe={stripePromise} options={options}>
        <CardHoldInner ref={ref} onCardChange={onCardChange} />
      </Elements>
    );
  }
);

StripeCardHoldPanel.displayName = 'StripeCardHoldPanel';

export default StripeCardHoldPanel;
