import { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

type AuthMode = 'signin' | 'signup' | 'forgot';

export default function AuthPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { signIn, signUp, sendPasswordReset } = useAuth();
  const toast = useToast();

  const from = (location.state as { from?: string } | null)?.from || '/';

  const [mode, setMode] = useState<AuthMode>('signin');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');
    setSubmitting(true);

    try {
      if (mode === 'signin') {
        const { error } = await signIn(email, password);
        if (error) {
          setErrorMsg(error);
        } else {
          toast.success('Welcome back to Kenick VIP');
          navigate(from, { replace: true });
        }
      } else if (mode === 'signup') {
        if (!firstName.trim() || !lastName.trim() || !phone.trim()) {
          setErrorMsg('Please fill in your name, phone number, email, and password.');
          setSubmitting(false);
          return;
        }
        const { error, needsConfirmation } = await signUp({
          firstName,
          lastName,
          phone,
          email,
          password,
        });
        if (error) {
          setErrorMsg(error);
        } else if (needsConfirmation) {
          setInfoMsg('Account created! Please check your email to confirm your address, then sign in.');
          setMode('signin');
        } else {
          toast.success('Welcome to Kenick VIP');
          navigate(from, { replace: true });
        }
      } else {
        const { error } = await sendPasswordReset(email);
        if (error) {
          setErrorMsg(error);
        } else {
          setInfoMsg('Password reset link sent. Please check your email.');
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="kw-shell">
      <header className="kw-header">
        <div className="kw-header-inner">
          <img
            src="/Kenick-logo-favicon.png"
            alt="Kenick VIP"
            onClick={() => navigate('/')}
            style={{ width: 38, height: 38, borderRadius: 10, objectFit: 'cover', cursor: 'pointer' }}
          />
          <h1 className="kw-title">
            {mode === 'signin'
              ? 'Sign in'
              : mode === 'signup'
              ? 'Create account'
              : 'Reset password'}
          </h1>
          <div style={{ width: 40 }} />
        </div>
      </header>

      <main className="kw-main kw-main--narrow" style={{ paddingBottom: 40 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 24 }}>
          <img
            src="/Kenick-logo-favicon.png"
            alt="Kenick VIP"
            style={{ width: 40, height: 40, borderRadius: 10, objectFit: 'cover' }}
          />
          <div>
            <div style={{ fontSize: 18, fontWeight: 600, color: '#fff' }}>Kenick VIP</div>
            <div style={{ fontSize: 13, color: 'var(--kw-text-muted)' }}>
              {mode === 'signin'
                ? 'Sign in to reserve your luxury ride'
                : mode === 'signup'
                ? 'Create your executive chauffeur account'
                : 'Enter your email to receive a reset link'}
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="kw-card" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {mode === 'signup' && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                <div className="kw-field-group">
                  <label className="kw-field-label">First name</label>
                  <div className="kw-underline-wrap">
                    <input
                      className="kw-underline-input"
                      type="text"
                      placeholder="Kelvin"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <div className="kw-field-group">
                  <label className="kw-field-label">Last name</label>
                  <div className="kw-underline-wrap">
                    <input
                      className="kw-underline-input"
                      type="text"
                      placeholder="Feh"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      required
                    />
                  </div>
                </div>
              </div>

              <div className="kw-field-group">
                <label className="kw-field-label">Phone number (for SMS updates)</label>
                <div className="kw-underline-wrap">
                  <input
                    className="kw-underline-input"
                    type="tel"
                    placeholder="+1 555 019 2834"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    required
                  />
                </div>
              </div>
            </>
          )}

          <div className="kw-field-group">
            <label className="kw-field-label">Email address</label>
            <div className="kw-underline-wrap">
              <input
                className="kw-underline-input"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
          </div>

          {mode !== 'forgot' && (
            <div className="kw-field-group">
              <label className="kw-field-label">Password</label>
              <div className="kw-underline-wrap">
                <input
                  className="kw-underline-input"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={6}
                />
                <button
                  type="button"
                  className="kw-clear-btn"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label="Toggle password visibility"
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div style={{ fontSize: 13, color: 'var(--kw-error)' }}>{errorMsg}</div>
          )}
          {infoMsg && (
            <div style={{ fontSize: 13, color: 'var(--kw-success)' }}>{infoMsg}</div>
          )}

          <button type="submit" className="kw-primary-btn" disabled={submitting}>
            {submitting
              ? 'Please wait...'
              : mode === 'signin'
              ? 'Sign in'
              : mode === 'signup'
              ? 'Create account'
              : 'Send reset link'}
          </button>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, paddingTop: 4 }}>
            {mode === 'signin' ? (
              <>
                <button
                  type="button"
                  onClick={() => { setMode('forgot'); setErrorMsg(''); setInfoMsg(''); }}
                  style={{ background: 'none', border: 'none', color: 'var(--kw-text-muted)', fontSize: 13, cursor: 'pointer', padding: 0 }}
                >
                  Forgot password?
                </button>
                <button
                  type="button"
                  onClick={() => { setMode('signup'); setErrorMsg(''); setInfoMsg(''); }}
                  style={{ background: 'none', border: 'none', color: 'var(--kw-gold)', fontSize: 13, fontWeight: 600, cursor: 'pointer', padding: 0 }}
                >
                  Create account
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => { setMode('signin'); setErrorMsg(''); setInfoMsg(''); }}
                style={{ background: 'none', border: 'none', color: 'var(--kw-gold)', fontSize: 13, fontWeight: 600, cursor: 'pointer', padding: 0 }}
              >
                Already have an account? Sign in
              </button>
            )}
          </div>
        </form>
      </main>
    </div>
  );
}
