import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, MapPin, Calendar } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';

interface RideRow {
  id: string;
  pickup_address: string;
  dropoff_address: string;
  fare_amount: number;
  status: string;
  type: string;
  scheduled_time: string | null;
  created_at: string;
}

export default function MyRidesPage() {
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const [rides, setRides] = useState<RideRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      navigate('/auth', { state: { from: '/rides' }, replace: true });
      return;
    }
    setLoading(true);
    setErrorMsg('');
    supabase
      .from('ride_requests')
      .select('id, pickup_address, dropoff_address, fare_amount, status, type, scheduled_time, created_at')
      .eq('passenger_id', user.id)
      .order('created_at', { ascending: false })
      .limit(30)
      .then(({ data, error }) => {
        if (error) {
          setErrorMsg('Unable to load your rides. Please try again.');
        } else {
          setRides((data as RideRow[]) || []);
        }
        setLoading(false);
      });
  }, [user, authLoading, navigate]);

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
            {rides.map((r) => (
              <div key={r.id} className="kw-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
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
                    {r.status}
                  </span>
                  <span style={{ fontSize: 16, fontWeight: 600, color: '#fff' }}>
                    ${Number(r.fare_amount || 0).toFixed(2)}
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
                  <span>
                    {new Date(r.scheduled_time || r.created_at).toLocaleString()}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
