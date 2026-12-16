import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  Bus,
  Calendar,
  CheckCircle2,
  DollarSign,
  LogOut,
  MapPin,
  Navigation,
  Power,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { supabase } from '../lib/supabase';

type DriverTab = 'available' | 'active' | 'completed';

interface DriverDetails {
  status: string;
  is_online: boolean;
  rating: number | null;
}

interface RequestRow {
  id: string;
  passenger_id: string;
  pickup_address: string;
  dropoff_address: string;
  fare_amount: number;
  type: string;
  vehicle_category?: string | null;
  quote_status?: string | null;
  scheduled_time: string | null;
  passenger_note: string | null;
  created_at: string;
}

interface RideRow {
  id: string;
  passenger_id: string;
  pickup_address: string;
  dropoff_address: string;
  fare_amount: number;
  status: string;
  type: string;
  is_bus_quote?: boolean;
  platform_fee_amount?: number;
  scheduled_time: string | null;
  passenger_note: string | null;
  created_at: string;
}

export default function DriverHomePage() {
  const navigate = useNavigate();
  const { user, profile, loading: authLoading, signOut } = useAuth();
  const toast = useToast();

  const [tab, setTab] = useState<DriverTab>('available');
  const [driverDetails, setDriverDetails] = useState<DriverDetails | null>(null);
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [activeRides, setActiveRides] = useState<RideRow[]>([]);
  const [completedRides, setCompletedRides] = useState<RideRow[]>([]);
  const [totalEarnings, setTotalEarnings] = useState(0);
  const [loading, setLoading] = useState(true);
  const [togglingOnline, setTogglingOnline] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Affiliate Bus quote modal state
  const [quotingReq, setQuotingReq] = useState<RequestRow | null>(null);
  const [quoteAmount, setQuoteAmount] = useState('');
  const [quoteNotes, setQuoteNotes] = useState('');
  const [submittingQuote, setSubmittingQuote] = useState(false);

  const [declinedIds, setDeclinedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('kenick_driver_declined_ids');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const isAffiliate =
    Boolean(profile?.is_affiliate) ||
    user?.user_metadata?.role === 'Affiliate';

  const isChauffeur =
    profile?.role === 'chauffeur' ||
    isAffiliate ||
    user?.user_metadata?.role === 'Chauffeur';

  const loadDashboard = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [ddRes, reqRes, activeRes, compRes, txRes] = await Promise.all([
        supabase
          .from('driver_details')
          .select('status, is_online, rating')
          .eq('profile_id', user.id)
          .maybeSingle(),
        supabase
          .from('ride_requests')
          .select('id, passenger_id, pickup_address, dropoff_address, fare_amount, type, vehicle_category, quote_status, scheduled_time, passenger_note, created_at')
          .eq('status', 'pending')
          .order('created_at', { ascending: false })
          .limit(40),
        supabase
          .from('rides')
          .select('id, passenger_id, pickup_address, dropoff_address, fare_amount, status, type, is_bus_quote, platform_fee_amount, scheduled_time, passenger_note, created_at')
          .eq('driver_id', user.id)
          .in('status', ['accepted', 'arriving', 'in_progress'])
          .order('created_at', { ascending: false }),
        supabase
          .from('rides')
          .select('id, passenger_id, pickup_address, dropoff_address, fare_amount, status, type, is_bus_quote, platform_fee_amount, scheduled_time, passenger_note, created_at')
          .eq('driver_id', user.id)
          .eq('status', 'completed')
          .order('created_at', { ascending: false })
          .limit(30),
        supabase
          .from('transactions')
          .select('amount')
          .eq('user_id', user.id)
          .eq('type', 'ride_payment')
          .eq('status', 'completed'),
      ]);

      if (ddRes.data) {
        setDriverDetails(ddRes.data as DriverDetails);
      }
      setRequests(((reqRes.data as RequestRow[]) || []).filter((r) => !declinedIds.includes(r.id)));
      const activeList = (activeRes.data as RideRow[]) || [];
      setActiveRides(activeList);
      const compList = (compRes.data as RideRow[]) || [];
      setCompletedRides(compList);

      const txSum = ((txRes.data as { amount: number }[]) || []).reduce(
        (sum, row) => sum + Number(row.amount || 0),
        0
      );
      const rideSum = compList.reduce((sum, r) => {
        const gross = Number(r.fare_amount || 0);
        const fee = r.is_bus_quote ? Number(r.platform_fee_amount || gross * 0.3) : 0;
        return sum + (gross - fee);
      }, 0);
      setTotalEarnings(txSum > 0 ? txSum : rideSum);
    } catch {
      toast.error('Failed to load chauffeur dashboard');
    } finally {
      setLoading(false);
    }
  }, [user, declinedIds, toast]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      navigate('/auth', { state: { from: '/driver' }, replace: true });
      return;
    }
    if (!isChauffeur) {
      navigate('/', { replace: true });
      return;
    }
    loadDashboard();
  }, [user, authLoading, isChauffeur, navigate, loadDashboard]);

  useEffect(() => {
    if (!user || !isChauffeur) return;
    const channel = supabase
      .channel('driver-requests-feed')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'ride_requests' },
        () => {
          loadDashboard();
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [user, isChauffeur, loadDashboard]);

  const handleToggleOnline = async () => {
    if (!user) return;
    if (driverDetails?.status !== 'approved') {
      toast.warning('Your account must be approved by an admin before going online.');
      return;
    }
    const nextOnline = !driverDetails.is_online;
    setTogglingOnline(true);
    try {
      const updatePayload: Record<string, any> = { is_online: nextOnline };
      if (nextOnline && navigator.geolocation) {
        await new Promise<void>((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              updatePayload.last_location = `SRID=4326;POINT(${pos.coords.longitude} ${pos.coords.latitude})`;
              resolve();
            },
            () => resolve(),
            { timeout: 3000 }
          );
        });
      }
      const { error } = await supabase
        .from('driver_details')
        .update(updatePayload)
        .eq('profile_id', user.id);
      if (error) throw error;
      setDriverDetails((prev) => (prev ? { ...prev, is_online: nextOnline } : prev));
      toast.success(nextOnline ? 'You are now online' : 'You are now offline');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update status');
    } finally {
      setTogglingOnline(false);
    }
  };

  const handleAcceptRide = async (req: RequestRow) => {
    if (!user) return;
    if (driverDetails?.status !== 'approved') {
      toast.warning('Your account is pending admin approval.');
      return;
    }
    setBusyId(req.id);
    try {
      const { data: accepted, error } = await supabase.rpc('accept_ride', {
        ride_uuid: req.id,
        driver_uuid: user.id,
      });
      if (error) throw error;
      if (!accepted) {
        toast.info('This ride was already accepted or is unavailable.');
      } else {
        toast.success('Trip accepted!');
        setTab('active');
      }
      await loadDashboard();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to accept trip');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeclineLocal = (reqId: string) => {
    const next = [...declinedIds, reqId];
    setDeclinedIds(next);
    try {
      localStorage.setItem('kenick_driver_declined_ids', JSON.stringify(next.slice(-100)));
    } catch {
      // ignore
    }
    setRequests((prev) => prev.filter((r) => r.id !== reqId));
  };

  const handleSubmitQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quotingReq) return;
    const amt = parseFloat(quoteAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error('Please enter a valid quote amount');
      return;
    }
    setSubmittingQuote(true);
    try {
      const { error } = await supabase.rpc('submit_bus_quote', {
        p_ride_request_id: quotingReq.id,
        p_amount: amt,
        p_notes: quoteNotes.trim() || null,
      });
      if (error) throw error;
      toast.success('Bus quote sent to client! (70% payout after 30% platform fee)');
      setQuotingReq(null);
      setQuoteAmount('');
      setQuoteNotes('');
      await loadDashboard();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to submit Bus quote');
    } finally {
      setSubmittingQuote(false);
    }
  };

  const handleAdvanceRideStatus = async (ride: RideRow, nextStatus: 'arriving' | 'in_progress' | 'completed') => {
    setBusyId(ride.id);
    try {
      const { error } = await supabase
        .from('rides')
        .update({ status: nextStatus })
        .eq('id', ride.id);
      if (error) throw error;

      if (nextStatus === 'completed') {
        const { error: capErr } = await supabase.functions.invoke('payments', {
          body: {
            action: 'capture-ride-payment',
            data: { ride_id: ride.id },
          },
        });
        if (capErr) {
          toast.warning('Trip marked completed, but payment capture needs attention.');
        } else {
          toast.success('Trip completed & payment captured!');
        }
      } else {
        toast.success(`Trip status updated to ${nextStatus.replace('_', ' ')}`);
      }
      await loadDashboard();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update trip status');
    } finally {
      setBusyId(null);
    }
  };

  const isApproved = driverDetails?.status === 'approved';
  const isOnline = Boolean(driverDetails?.is_online);

  return (
    <div className="kw-shell">
      <header className="kw-header">
        <div className="kw-header-inner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <img
              src="/Kenick-logo-favicon.png"
              alt="Kenick VIP"
              style={{ width: 34, height: 34, borderRadius: 8, objectFit: 'cover' }}
            />
            <div>
              <div style={{ fontSize: 15, fontWeight: 600, color: '#fff', lineHeight: 1.1 }}>
                Kenick VIP
              </div>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--kw-gold)', letterSpacing: '0.06em' }}>
                {isAffiliate ? 'AFFILIATE PORTAL' : 'CHAUFFEUR PORTAL'}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              onClick={handleToggleOnline}
              disabled={togglingOnline}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '7px 14px',
                borderRadius: 999,
                border: `1px solid ${isOnline ? 'rgba(34, 197, 94, 0.5)' : 'var(--kw-border)'}`,
                background: isOnline ? 'rgba(34, 197, 94, 0.16)' : 'var(--kw-surface-elevated)',
                color: isOnline ? '#4ade80' : '#fff',
                fontSize: 12.5,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <Power size={14} />
              <span>{isOnline ? 'Online' : 'Offline'}</span>
            </button>

            <button
              type="button"
              className="kw-circle-btn"
              onClick={() => navigate('/notifications')}
              aria-label="Notifications"
            >
              <Bell size={17} />
            </button>

            <button
              type="button"
              className="kw-circle-btn"
              onClick={async () => {
                await signOut();
                navigate('/auth', { replace: true });
              }}
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </header>

      <main className="kw-main kw-main--medium" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {!loading && !isApproved && (
          <div
            className="kw-card"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              borderColor: 'rgba(244, 197, 34, 0.45)',
              background: 'var(--kw-gold-soft)',
            }}
          >
            <ShieldAlert size={20} style={{ color: 'var(--kw-gold)', flexShrink: 0 }} />
            <div style={{ fontSize: 13.5, lineHeight: 1.45 }}>
              <strong>Account status: {driverDetails?.status || 'pending'}</strong> — An administrator must approve your
              chauffeur credentials before you can go online or accept trips.
            </div>
          </div>
        )}

        {/* Metrics Row */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
          <div className="kw-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: 12, color: 'var(--kw-text-muted)' }}>Completed Trips</div>
              <div style={{ fontSize: 22, fontWeight: 700, marginTop: 2 }}>{completedRides.length}</div>
            </div>
            <CheckCircle2 size={22} style={{ color: 'var(--kw-gold)' }} />
          </div>

          <div className="kw-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: 12, color: 'var(--kw-text-muted)' }}>Net Earnings</div>
              <div style={{ fontSize: 22, fontWeight: 700, marginTop: 2 }}>${totalEarnings.toFixed(2)}</div>
            </div>
            <DollarSign size={22} style={{ color: '#4ade80' }} />
          </div>

          <div className="kw-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: 12, color: 'var(--kw-text-muted)' }}>Active Trips</div>
              <div style={{ fontSize: 22, fontWeight: 700, marginTop: 2 }}>{activeRides.length}</div>
            </div>
            <Navigation size={22} style={{ color: 'var(--kw-gold)' }} />
          </div>
        </div>

        {/* Tabs + Refresh */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 8 }}>
            {([
              { id: 'available', label: `Available (${requests.length})` },
              { id: 'active', label: `Active (${activeRides.length})` },
              { id: 'completed', label: `Completed (${completedRides.length})` },
            ] as { id: DriverTab; label: string }[]).map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  style={{
                    padding: '8px 16px',
                    borderRadius: 999,
                    border: active ? '1px solid var(--kw-gold)' : '1px solid var(--kw-border)',
                    background: active ? 'var(--kw-gold-soft)' : 'var(--kw-surface)',
                    color: active ? 'var(--kw-gold)' : '#fff',
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={loadDashboard}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '8px 14px',
              borderRadius: 999,
              border: '1px solid var(--kw-border)',
              background: 'var(--kw-surface)',
              color: '#fff',
              fontSize: 12.5,
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={14} />
            <span>Refresh</span>
          </button>
        </div>

        {/* Tab Content */}
        {loading ? (
          <div className="kw-card" style={{ textAlign: 'center', color: 'var(--kw-text-muted)', padding: 36 }}>
            Loading chauffeur feed...
          </div>
        ) : tab === 'available' ? (
          requests.length === 0 ? (
            <div className="kw-card" style={{ textAlign: 'center', padding: 36, color: 'var(--kw-text-muted)' }}>
              No available requests right now. Stay online to receive incoming VIP dispatches.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {requests.map((r) => {
                const isBus = r.vehicle_category === 'Buses';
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
                          {isBus ? 'Bus Quote Request' : r.type}
                        </span>
                        {isBus && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--kw-text-muted)' }}>
                            <Bus size={13} /> Affiliate Only
                          </span>
                        )}
                      </div>
                      <span style={{ fontSize: 16, fontWeight: 700, color: isBus ? 'var(--kw-gold)' : '#fff' }}>
                        {isBus ? 'Quote Required' : `$${Number(r.fare_amount || 0).toFixed(2)}`}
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

                    {r.passenger_note && (
                      <div style={{ fontSize: 12.5, color: 'var(--kw-text-muted)', background: 'var(--kw-surface-elevated)', padding: '8px 10px', borderRadius: 8 }}>
                        {r.passenger_note}
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
                      <button
                        type="button"
                        onClick={() => handleDeclineLocal(r.id)}
                        style={{
                          padding: '8px 16px',
                          borderRadius: 999,
                          border: '1px solid var(--kw-border)',
                          background: 'transparent',
                          color: '#fff',
                          fontSize: 13,
                          cursor: 'pointer',
                        }}
                      >
                        Decline
                      </button>
                      {isBus ? (
                        <button
                          type="button"
                          disabled={!isApproved}
                          onClick={() => {
                            setQuotingReq(r);
                            setQuoteAmount('');
                            setQuoteNotes('');
                          }}
                          style={{
                            padding: '8px 18px',
                            borderRadius: 999,
                            border: 'none',
                            background: 'var(--kw-gold)',
                            color: '#000',
                            fontWeight: 600,
                            fontSize: 13,
                            cursor: isApproved ? 'pointer' : 'not-allowed',
                            opacity: isApproved ? 1 : 0.5,
                          }}
                        >
                          Submit Quote
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!isApproved || busyId === r.id}
                          onClick={() => handleAcceptRide(r)}
                          style={{
                            padding: '8px 18px',
                            borderRadius: 999,
                            border: 'none',
                            background: 'var(--kw-gold)',
                            color: '#000',
                            fontWeight: 600,
                            fontSize: 13,
                            cursor: isApproved ? 'pointer' : 'not-allowed',
                            opacity: isApproved ? 1 : 0.5,
                          }}
                        >
                          {busyId === r.id ? 'Accepting...' : 'Accept Trip'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : tab === 'active' ? (
          activeRides.length === 0 ? (
            <div className="kw-card" style={{ textAlign: 'center', padding: 36, color: 'var(--kw-text-muted)' }}>
              No active trips right now.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {activeRides.map((r) => (
                <div key={r.id} className="kw-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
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
                      {r.status.replace('_', ' ')}
                    </span>
                    <span style={{ fontSize: 16, fontWeight: 700 }}>${Number(r.fare_amount || 0).toFixed(2)}</span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13.5 }}>
                    <MapPin size={15} style={{ color: 'var(--kw-gold)', marginTop: 2, flexShrink: 0 }} />
                    <div>
                      <div style={{ color: '#fff', fontWeight: 500 }}>{r.pickup_address}</div>
                      <div style={{ color: 'var(--kw-text-muted)', marginTop: 2 }}>→ {r.dropoff_address}</div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                    {r.status === 'accepted' && (
                      <button
                        type="button"
                        className="kw-primary-btn"
                        style={{ width: 'auto', padding: '0 20px', height: 40 }}
                        disabled={busyId === r.id}
                        onClick={() => handleAdvanceRideStatus(r, 'arriving')}
                      >
                        Mark Arriving
                      </button>
                    )}
                    {r.status === 'arriving' && (
                      <button
                        type="button"
                        className="kw-primary-btn"
                        style={{ width: 'auto', padding: '0 20px', height: 40 }}
                        disabled={busyId === r.id}
                        onClick={() => handleAdvanceRideStatus(r, 'in_progress')}
                      >
                        Start Trip
                      </button>
                    )}
                    {r.status === 'in_progress' && (
                      <button
                        type="button"
                        className="kw-primary-btn"
                        style={{ width: 'auto', padding: '0 20px', height: 40 }}
                        disabled={busyId === r.id}
                        onClick={() => handleAdvanceRideStatus(r, 'completed')}
                      >
                        Complete Trip & Capture
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : completedRides.length === 0 ? (
          <div className="kw-card" style={{ textAlign: 'center', padding: 36, color: 'var(--kw-text-muted)' }}>
            No completed trips yet.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {completedRides.map((r) => {
              const gross = Number(r.fare_amount || 0);
              const fee = r.is_bus_quote ? Number(r.platform_fee_amount || gross * 0.3) : 0;
              const net = gross - fee;
              return (
                <div key={r.id} className="kw-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12, color: '#4ade80', fontWeight: 600 }}>COMPLETED</span>
                    <span style={{ fontSize: 16, fontWeight: 600 }}>
                      ${net.toFixed(2)}
                      {r.is_bus_quote && (
                        <span style={{ fontSize: 11.5, color: 'var(--kw-text-muted)', marginLeft: 6 }}>
                          (after 30% platform fee)
                        </span>
                      )}
                    </span>
                  </div>
                  <div style={{ fontSize: 13.5, color: '#fff' }}>{r.pickup_address} → {r.dropoff_address}</div>
                  <div style={{ fontSize: 12, color: 'var(--kw-text-muted)' }}>
                    {new Date(r.scheduled_time || r.created_at).toLocaleString()}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Affiliate Bus Quote Dialog */}
      {quotingReq && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            zIndex: 1000,
          }}
        >
          <form
            onSubmit={handleSubmitQuote}
            className="kw-card"
            style={{ maxWidth: 440, width: '100%', display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>Submit Bus Quote</h2>
            <div style={{ fontSize: 13, color: 'var(--kw-text-muted)' }}>
              {quotingReq.pickup_address} → {quotingReq.dropoff_address}
            </div>

            <div className="kw-field-group">
              <label htmlFor="bus-quote-amt" className="kw-field-label">Quote Amount (USD)</label>
              <div className="kw-underline-wrap">
                <input
                  id="bus-quote-amt"
                  className="kw-underline-input"
                  type="number"
                  step="0.01"
                  min="1"
                  placeholder="e.g. 650.00"
                  value={quoteAmount}
                  onChange={(e) => setQuoteAmount(e.target.value)}
                  required
                />
              </div>
              <span style={{ fontSize: 11.5, color: 'var(--kw-text-muted)' }}>
                Platform fee is 30% after trip completion (you receive 70%).
              </span>
            </div>

            <div className="kw-field-group">
              <label htmlFor="bus-quote-notes" className="kw-field-label">Notes (optional)</label>
              <div className="kw-underline-wrap">
                <input
                  id="bus-quote-notes"
                  className="kw-underline-input"
                  type="text"
                  placeholder="Vehicle details, capacity, amenities..."
                  value={quoteNotes}
                  onChange={(e) => setQuoteNotes(e.target.value)}
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 6 }}>
              <button
                type="button"
                onClick={() => setQuotingReq(null)}
                style={{
                  padding: '8px 16px',
                  borderRadius: 999,
                  border: '1px solid var(--kw-border)',
                  background: 'transparent',
                  color: '#fff',
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="kw-primary-btn"
                style={{ width: 'auto', padding: '0 20px', height: 42 }}
                disabled={submittingQuote}
              >
                {submittingQuote ? 'Sending...' : 'Send Quote'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
