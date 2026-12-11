// Google sign-in (Google Identity Services, token flow). Each person signs in with their own company
// Google account; the app then reads/writes the sheet as that person. No secret is stored anywhere:
// the Client ID is public by design, and the access token is short-lived (≈1h) and kept in this browser.

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    google?: any;
  }
}

export const CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '';
export const SHEET_ID: string = import.meta.env.VITE_SHEET_ID ?? '';
export const googleConfigured = !!(CLIENT_ID && SHEET_ID);

const SCOPES = 'https://www.googleapis.com/auth/spreadsheets openid email profile';
const TOKEN_KEY = 't2:google';

export interface GoogleUser {
  name: string;
  email: string;
  picture: string;
}

interface Saved {
  accessToken: string;
  expiresAt: number;
  user: GoogleUser;
}

let saved: Saved | null = read();

function read(): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null') as Saved | null;
    return s && s.accessToken ? s : null;
  } catch {
    return null;
  }
}

function write(s: Saved | null) {
  saved = s;
  try {
    if (s) localStorage.setItem(TOKEN_KEY, JSON.stringify(s));
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage blocked: keep it in memory for this tab */
  }
}

/** Signed in again with a different account than the one that was working. */
export class WrongAccount extends Error {}

const valid = (s: Saved | null) => !!s && s.expiresAt - 60_000 > Date.now();

/** Use the sign-in another tab stored, if it's for the same account. */
function adopt(): boolean {
  const other = read();
  if (!saved || !valid(other) || other!.user.email !== saved.user.email) return false;
  saved = other;
  return true;
}

/** A valid access token, or null when signed out / expired (with a 1-minute safety margin). */
export function accessToken(): string | null {
  return saved && (valid(saved) || adopt()) ? saved.accessToken : null;
}

/** Calls `onSignIn` when the same account signs in again in another tab. Returns a function that stops watching. */
export function watchOtherTabs(onSignIn: (u: GoogleUser) => void): () => void {
  const h = (e: StorageEvent) => {
    if (e.key === TOKEN_KEY && adopt()) onSignIn(saved!.user);
  };
  window.addEventListener('storage', h);
  return () => window.removeEventListener('storage', h);
}

/** The last signed-in user, even if the token expired (used to pre-select the account on re-sign-in). */
export function lastUser(): GoogleUser | null {
  return saved?.user ?? null;
}

let gisLoading: Promise<void> | null = null;
function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  gisLoading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      gisLoading = null;
      reject(new Error('Could not load Google sign-in. Check your connection.'));
    };
    document.head.appendChild(s);
  });
  return gisLoading;
}

/**
 * Opens Google's sign-in popup. Must be called from a click (browsers block popups otherwise).
 * `sameAs` = only accept this account; another one is refused without changing anything.
 */
export async function signIn(sameAs?: string, pickAccount = false): Promise<GoogleUser> {
  await loadGis();
  const hint = saved?.user.email;
  const resp: any = await new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPES,
      hint,
      // Returning users who already consented get a quick popup that closes by itself.
      prompt: pickAccount ? 'select_account' : hint ? '' : undefined,
      callback: (r: any) => (r.error ? reject(new Error(r.error_description || r.error)) : resolve(r)),
      error_callback: (e: any) =>
        reject(new Error(e?.type === 'popup_closed' ? 'Sign-in was cancelled.' : e?.message || 'Sign-in failed.')),
    });
    client.requestAccessToken();
  });

  const info = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${resp.access_token}` },
  }).then((r) => (r.ok ? r.json() : Promise.reject(new Error('Could not read your Google profile.'))));

  if (sameAs && !saved) throw new Error('Signed out.'); // signed out while the popup was open
  if (sameAs && String(info.email).toLowerCase() !== sameAs.toLowerCase()) throw new WrongAccount(`That was ${info.email}. Please sign in as ${sameAs}.`);

  const user: GoogleUser = { name: info.name || info.email, email: info.email, picture: info.picture ?? '' };
  write({ accessToken: resp.access_token, expiresAt: Date.now() + Number(resp.expires_in ?? 3600) * 1000, user });
  return user;
}

const RENEW_AHEAD_MS = 10 * 60_000;
const RETRY_AFTER_MS = 5 * 60_000;
let renewing: Promise<boolean> | null = null;
let lastTry = 0;

/**
 * Get a fresh token shortly before the current one runs out: a returning user who already consented gets a popup that
 * closes by itself. Only call this from a click, or the popup is blocked or interrupts someone's typing. Only the same
 * account is accepted. Failures are silent: the "Sign in again" bar covers an expired token.
 * Returns true when a renewal happened.
 */
export function renewSoon(now = Date.now()): Promise<boolean> {
  if (!saved || !accessToken() || saved.expiresAt - now > RENEW_AHEAD_MS || now - lastTry < RETRY_AFTER_MS) return Promise.resolve(false);
  return (renewing ??= (async () => {
    lastTry = now;
    try {
      await signIn(saved!.user.email);
      return true;
    } catch {
      return false;
    } finally {
      renewing = null;
    }
  })());
}

export function signOut(): void {
  const t = saved?.accessToken;
  write(null);
  if (t && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(t, () => {});
}
