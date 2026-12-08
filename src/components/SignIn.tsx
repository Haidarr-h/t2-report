import { useState } from 'react';
import { signIn, type GoogleUser } from '../lib/google';

interface Props {
  onSignedIn: (u: GoogleUser) => void;
  error?: string;
  /** Shown when the session expired, to make clear nothing was lost. */
  expired?: boolean;
  onSwitchAccount?: () => void;
}

export default function SignIn({ onSignedIn, error, expired, onSwitchAccount }: Props) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  return (
    <div className="signin">
      <div className="card signin-card">
        <span className="logo big-logo">T2</span>
        <h1>T2 Report</h1>
        <p className="muted">
          {expired ? 'Your session expired. Sign in again to continue — nothing was lost.' : 'Sign in with your company Google account to open the T2 issue tracker.'}
        </p>
        <button
          className="google-btn"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setErr('');
            try {
              onSignedIn(await signIn());
            } catch (e) {
              setErr((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <GoogleG />
          {busy ? 'Signing in…' : 'Sign in with Google'}
        </button>
        {(err || error) && <p className="banner error inline-banner">{err || error}</p>}
        {error && onSwitchAccount && (
          <button className="ghost small" onClick={onSwitchAccount}>
            Use a different account
          </button>
        )}
        <p className="muted small">Only people the T2 Report sheet is shared with can see the data.</p>
      </div>
    </div>
  );
}

function GoogleG() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
