import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { useToast } from '../context/ToastContext';

export default function NotificationsPage() {
  const navigate = useNavigate();
  const { user, profile, loading: authLoading, refreshProfile } = useAuth();
  const toast = useToast();

  const [pushRideStatus, setPushRideStatus] = useState(false);
  const [pushPersonalized, setPushPersonalized] = useState(true);
  const [smsRideStatus, setSmsRideStatus] = useState(true);

  useEffect(() => {
    if (!authLoading && !user) {
      navigate('/auth', { replace: true });
    }
  }, [authLoading, user, navigate]);

  useEffect(() => {
    if (profile) {
      setPushRideStatus(profile.push_ride_status_enabled);
      setPushPersonalized(profile.push_personalized_enabled);
      setSmsRideStatus(profile.sms_notifications_enabled);
    }
  }, [profile]);

  const updatePref = async (
    column: 'push_ride_status_enabled' | 'push_personalized_enabled' | 'sms_notifications_enabled',
    val: boolean,
    revert: () => void
  ) => {
    if (!user) {
      revert();
      navigate('/auth');
      return;
    }
    const { error } = await supabase
      .from('profiles')
      .update({ [column]: val })
      .eq('id', user.id);

    if (error) {
      revert();
      toast.error('Failed to update notification setting');
      return;
    }
    await refreshProfile();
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
          <h1 className="kw-title">Notifications</h1>
          <div style={{ width: 40 }} />
        </div>
      </header>

      <main className="kw-main kw-main--medium">
        <p style={{ fontSize: 15.5, fontWeight: 500, color: '#fff', marginTop: 0, marginBottom: 24 }}>
          Choose which updates you want to receive and how.
        </p>

        <div style={{ fontSize: 14, color: 'var(--kw-text-muted)', marginBottom: 8 }}>
          Push notifications
        </div>
        <div className="kw-card" style={{ padding: '4px 18px', marginBottom: 24 }}>
          <ToggleRow
            title="Ride status, rate the ride"
            checked={pushRideStatus}
            onChange={(val) => {
              const prev = pushRideStatus;
              setPushRideStatus(val);
              updatePref('push_ride_status_enabled', val, () => setPushRideStatus(prev));
            }}
          />
          <div style={{ height: 1, background: 'var(--kw-border-subtle)' }} />
          <ToggleRow
            title="Personalized updates and offers, curated travel tips, feedback requests"
            checked={pushPersonalized}
            onChange={(val) => {
              const prev = pushPersonalized;
              setPushPersonalized(val);
              updatePref('push_personalized_enabled', val, () => setPushPersonalized(prev));
            }}
          />
        </div>

        <div style={{ fontSize: 14, color: 'var(--kw-text-muted)', marginBottom: 8 }}>
          SMS messages
        </div>
        <div className="kw-card" style={{ padding: '4px 18px', marginBottom: 16 }}>
          <ToggleRow
            title="Ride status"
            checked={smsRideStatus}
            onChange={(val) => {
              const prev = smsRideStatus;
              setSmsRideStatus(val);
              updatePref('sms_notifications_enabled', val, () => setSmsRideStatus(prev));
            }}
          />
        </div>

        <p style={{ fontSize: 12.5, color: 'var(--kw-text-muted)', margin: 0 }}>
          Booking confirmation emails are always sent to your account email address.
        </p>
      </main>
    </div>
  );
}

function ToggleRow({
  title,
  checked,
  onChange,
}: {
  title: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '14px 0' }}>
      <span style={{ fontSize: 15, fontWeight: 500, color: '#fff', lineHeight: 1.35 }}>
        {title}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        style={{
          width: 48,
          height: 28,
          borderRadius: 999,
          border: 'none',
          cursor: 'pointer',
          position: 'relative',
          flexShrink: 0,
          background: checked ? 'var(--kw-gold)' : 'rgba(255,255,255,0.18)',
          transition: 'background 0.2s',
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: 3,
            left: checked ? 23 : 3,
            width: 22,
            height: 22,
            borderRadius: '50%',
            background: '#fff',
            transition: 'left 0.2s',
          }}
        />
      </button>
    </div>
  );
}
