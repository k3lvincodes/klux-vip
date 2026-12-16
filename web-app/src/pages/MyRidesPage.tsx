import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, MapPin, Calendar, Bus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { supabase } from '../lib/supabase';
import StripeCardHoldPanel, { type StripeCardHoldHandle } from '../components/StripeCardHoldPanel';

interface RideRow {
  id: string;
  pickup_address: string;
  dropoff_address: string;
  fare_amount: number;
  status: string;
  type: string;
  vehicle_category?: string | null;
  quote_status?: string | null;
  declined_quotes_count?: number | null;
  scheduled_time: string | null;
  created_at: string;
}

interface BusQuoteRow {
  id: string;
  ride_request_id: string;
  affiliate_id: string;
  quoted_amount: number;
  notes: string | null;
  status: 'pending' | 'accepted' | 'declined';
  created_at: string;
}

export default function MyRidesPage() {
  const navigate = useNavigate();
  const { user, profile, loading: authLoading } = useAuth();
  const toast = useToast();
  const [rides, setRides] = useState<RideRow[]>([]);
  const [quotesByRide, setQuotesByRide] = useState<Record<string, BusQuoteRow[]>>({});
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [activeAcceptQuoteId, setActiveAcceptQuoteId] = useState<string | null>(null);
  const [cardComplete, setCardComplete] = useState(false);
  const [cardError, setCardError] = useState<string | undefined>(undefined);
  const [busyQuoteId, setBusyQuoteId] = useState<string | null>(null);
  const cardHoldRef = useRef<StripeCardHoldHandle | null>(null);

  const loadRides = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setErrorMsg('');
    const { data, error } = await supabase
      .from('ride_requests')
      .select('id, pickup_address, dropoff_address, fare_amount, status, type, vehicle_category, quote_status, declined_quotes_count, scheduled_time, created_at')
      .eq('passenger_id', user.id)
      .order('created_at', { ascending: false })
      .limit(30);

    if (error) {
      setErrorMsg('Unable to load your rides. Please try again.');
      setLoading(false);
      return;
    }

    const rideList = (data as RideRow[]) || [];
    setRides(rideList);

    const busIds = rideList.filter((r) => r.vehicle_category === 'Buses').map((r) => r.id);
    if (busIds.length > 0) {
      const { data: qData } = await supabase
        .from('bus_quotes')
        .select('id, ride_request_id, affiliate_id, quoted_amount, notes, status, created_at')
        .in('ride_request_id', busIds)
        .order('created_at', { ascending: false });

      const grouped: Record<string, BusQuoteRow[]> = {};
      for (const q of (qData as BusQuoteRow[] | null) || []) {
        if (!grouped[q.ride_request_id]) grouped[q.ride_request_id] = [];
        grouped[q.ride_request_id].push(q);
      }
      setQuotesByRide(grouped);
    } else {
      setQuotesByRide({});
    }
    setLoading(false);
  }, [user]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      navigate('/auth', { state: { from: '/rides' }, replace: true });
      return;
    }
    loadRides();
  }, [user, authLoading, navigate, loadRides]);

  const handleDeclineQuote = async (quoteId: string) => {
    setBusyQuoteId(quoteId);
    try {
      const { data, error } = await supabase.rpc('decline_bus_quote', { p_quote_id: quoteId });
      if (error) throw error;
      if (data?.reservation_cancelled) {
        toast.info('Reservation cancelled after 3 declined quotes.');
      } else {
        toast.info(`Quote declined (${data?.declined_quotes_count ?? 1}/3 declines).`);
      }
      setActiveAcceptQuoteId(null);
      await loadRides();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to decline quote');
    } finally {
      setBusyQuoteId(null);
    }
  };

  const handleAcceptAndAuthorize = async (quote: BusQuoteRow) => {
    if (!user) return;
    if (!cardComplete || !cardHoldRef.current) {
      toast.error(cardError || 'Please enter valid card details to lock in this quote');
      return;
    }
    setBusyQuoteId(quote.id);
    try {
      // 1. Initialize and confirm Stripe card hold BEFORE locking in the quote
      const { data: payData, error: payFnError } = await supabase.functions.invoke('payments', {
        body: {
          action: 'process-ride-payment',
          data: {
            ride_id: quote.ride_request_id,
            quote_id: quote.id,
            user_id: user.id,
            amount: Number(quote.quoted_amount),
            currency: 'usd',
            payment_method_type: 'card',
          },
        },
      });

      if (payFnError || !payData?.payment_intent_client_secret) {
        throw new Error(payFnError?.message || payData?.error || 'Unable to initialize card authorization');
      }

      const billingName = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ').trim();
      const holdResult = await cardHoldRef.current.confirmCardHold(
        payData.payment_intent_client_secret,
        user.email || undefined,
        billingName || undefined
      );

      if (!holdResult.ok) {
        throw new Error(holdResult.error || 'Card authorization failed');
      }

      // 2. Card hold succeeded — now lock in the quote and move to rides
      const { data: acceptedRideId, error: acceptErr } = await supabase.rpc('accept_bus_quote', {
        p_quote_id: quote.id,
      });
      if (acceptErr || !acceptedRideId) {
        await supabase.functions
          .invoke('payments', {
            body: {
              action: 'cancel-ride-payment',
              data: { ride_id: quote.ride_request_id },
            },
          })
          .catch(() => {});
        throw new Error(acceptErr?.message || 'Unable to accept quote');
      }

      toast.success('Quote accepted and reservation locked in!');
      setActiveAcceptQuoteId(null);
      await loadRides();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to accept quote');
    } finally {
      setBusyQuoteId(null);
    }
  };

  return (
    <div className="kw-shell">
      <header className="kw-header">
        <div className="kw-header-inner">
          <button
            type="button"
            className="kw-circle-btn"
            onClick={() => navigate(-1)}
            aria-label="Back"
          >
            <ArrowLeft size={18} />
          </button>
          <h1 className="kw-title">My rides</h1>
          <div style={{ width: 40 }} />
        </div>
      </header>

      <main className="kw-main kw-main--medium">
        {loading ? (
          <div className="kw-card" style={{ textAlign: 'center', color: 'var(--kw-text-muted)' }}>
            Loading your rides...
          </div>
        ) : errorMsg ? (
          <div className="kw-card" role="alert" style={{ textAlign: 'center', padding: 32, color: 'var(--kw-error)' }}>
            {errorMsg}
          </div>
        ) : rides.length === 0 ? (
          <div className="kw-card" style={{ textAlign: 'center', padding: 32 }}>
            <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 6 }}>No rides yet</div>
            <div style={{ fontSize: 13.5, color: 'var(--kw-text-muted)', marginBottom: 18 }}>
              Book your first Kenick VIP chauffeur ride.
            </div>
            <button type="button" className="kw-primary-btn" onClick={() => navigate('/')}>
              Book a ride
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {rides.map((r) => {
              const isBus = r.vehicle_category === 'Buses';
              const quotes = quotesByRide[r.id] || [];
              const pendingQuotes = quotes.filter((q) => q.status === 'pending');

              return (
                <div key={r.id} className="kw-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span
                        style={{
                          fontSize: 11.5,
                          fontWeight: 600,
                          textTransform: 'uppercase',
                          padding: '3px 10px',
                          borderRadius: 999,
                          background: 'var(--kw-gold-soft)',
                          color: 'var(--kw-gold)',
                        }}
                      >
                        {isBus && r.status === 'pending' ? r.quote_status?.replace('_', ' ') || 'awaiting quote' : r.status}
                      </span>
                      {isBus && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--kw-text-muted)' }}>
                          <Bus size={13} /> Bus
                        </span>
                      )}
                    </div>
                    <span style={{ fontSize: 16, fontWeight: 600, color: '#fff' }}>
                      {isBus && Number(r.fare_amount || 0) === 0
                        ? 'Quote pending'
                        : `$${Number(r.fare_amount || 0).toFixed(2)}`}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13.5 }}>
                    <MapPin size={15} style={{ color: 'var(--kw-gold)', marginTop: 2, flexShrink: 0 }} />
                    <div>
                      <div style={{ color: '#fff', fontWeight: 500 }}>{r.pickup_address}</div>
                      <div style={{ color: 'var(--kw-text-muted)', marginTop: 2 }}>→ {r.dropoff_address}</div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--kw-text-muted)' }}>
                    <Calendar size={13} />
                    <span>{new Date(r.scheduled_time || r.created_at).toLocaleString()}</span>
                  </div>

                  {isBus && r.status === 'pending' && pendingQuotes.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 6, paddingTop: 10, borderTop: '1px solid var(--kw-border-subtle)' }}>
                      <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--kw-gold)' }}>
                        Affiliate Quotes ({r.declined_quotes_count || 0}/3 declines used)
                      </div>
                      {pendingQuotes.map((q) => (
                        <div
                          key={q.id}
                          style={{
                            padding: 12,
                            borderRadius: 12,
                            background: 'var(--kw-surface-elevated)',
                            border: '1px solid var(--kw-border)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 10,
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontSize: 13.5, fontWeight: 600, color: '#fff' }}>
                              Quoted Price: ${Number(q.quoted_amount).toFixed(2)}
                            </span>
                            <div style={{ display: 'flex', gap: 8 }}>
                              <button
                                type="button"
                                disabled={busyQuoteId === q.id}
                                onClick={() => handleDeclineQuote(q.id)}
                                style={{
                                  padding: '6px 12px',
                                  borderRadius: 999,
                                  border: '1px solid var(--kw-border)',
                                  background: 'transparent',
                                  color: '#fff',
                                  fontSize: 12.5,
                                  cursor: 'pointer',
                                }}
                              >
                                Decline
                              </button>
                              <button
                                type="button"
                                disabled={busyQuoteId === q.id}
                                onClick={() => {
                                  setCardComplete(false);
                                  setCardError(undefined);
                                  setActiveAcceptQuoteId((prev) => (prev === q.id ? null : q.id));
                                }}
                                style={{
                                  padding: '6px 14px',
                                  borderRadius: 999,
                                  border: 'none',
                                  background: 'var(--kw-gold)',
                                  color: '#000',
                                  fontWeight: 600,
                                  fontSize: 12.5,
                                  cursor: 'pointer',
                                }}
                              >
                                Accept
                              </button>
                            </div>
                          </div>
                          {q.notes && (
                            <div style={{ fontSize: 12.5, color: 'var(--kw-text-muted)' }}>{q.notes}</div>
                          )}
                          {activeAcceptQuoteId === q.id && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 6 }}>
                              <StripeCardHoldPanel
                                ref={cardHoldRef}
                                onCardChange={(complete, err) => {
                                  setCardComplete(complete);
                                  setCardError(err);
                                }}
                              />
                              <button
                                type="button"
                                className="kw-primary-btn"
                                disabled={busyQuoteId === q.id}
                                onClick={() => handleAcceptAndAuthorize(q)}
                              >
                                {busyQuoteId === q.id
                                  ? 'Authorizing...'
                                  : `Lock In & Authorize $${Number(q.quoted_amount).toFixed(2)}`}
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
