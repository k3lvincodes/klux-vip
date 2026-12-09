import { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

type AuthMode = 'signin' | 'forgot';

export default function AuthPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { signIn, sendPasswordReset } = useAuth();
  const toast = useToast();

  const from = (location.state as { from?: string } | null)?.from || '/';

  const [mode, setMode] = useState<AuthMode>('signin');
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
            {mode === 'signin' ? 'Sign in' : 'Reset password'}
          </h1>
          <div style={{ width: 40 }} />
        </div>
      </header>

      <main
        className="kw-main kw-main--narrow"
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          paddingBottom: 40,
        }}
      >
        <form onSubmit={handleSubmit} className="kw-card" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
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
              : 'Send reset link'}
          </button>

          <div style={{ display: 'flex', justifyContent: 'flex-start', alignItems: 'center', paddingTop: 4 }}>
            {mode === 'signin' ? (
              <button
                type="button"
                onClick={() => { setMode('forgot'); setErrorMsg(''); setInfoMsg(''); }}
                style={{ background: 'none', border: 'none', color: 'var(--kw-text-muted)', fontSize: 13, cursor: 'pointer', padding: 0 }}
              >
                Forgot password?
              </button>
            ) : (
              <button
                type="button"
                onClick={() => { setMode('signin'); setErrorMsg(''); setInfoMsg(''); }}
                style={{ background: 'none', border: 'none', color: 'var(--kw-gold)', fontSize: 13, fontWeight: 600, cursor: 'pointer', padding: 0 }}
              >
                Back to Sign in
              </button>
            )}
          </div>
        </form>
      </main>
    </div>
  );
}
