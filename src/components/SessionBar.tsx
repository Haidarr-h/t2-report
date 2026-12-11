import { useEffect, useState } from 'react';
import { lastUser, signIn, WrongAccount, type GoogleUser } from '../lib/google';

/** Shown when the Google session expires: the page stays open, so nothing typed is lost. Sits above popups. */
export default function SessionBar({ onSignedIn }: { onSignedIn: (u: GoogleUser) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [pick, setPick] = useState(false);

  // Makes room for the bar (see --bar in styles.css).
  useEffect(() => {
    document.documentElement.classList.add('has-bar');
    return () => document.documentElement.classList.remove('has-bar');
  }, []);

  const go = async () => {
    setBusy(true);
    setErr('');
    try {
      onSignedIn(await signIn(lastUser()?.email, pick));
    } catch (e) {
      setErr((e as Error).message);
      setPick(e instanceof WrongAccount); // next time, show the account chooser
      setBusy(false);
    }
  };

  return (
    <div className="session-bar" role="alert" data-above-popups>
      <span>{err || 'Session expired. Sign in again to save your work.'}</span>
      <button className="primary small" onClick={go} disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in again'}
      </button>
    </div>
  );
}
