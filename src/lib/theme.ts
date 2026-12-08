// Theme preference: 'system' follows the OS; 'light' / 'dark' force it via <html data-theme>.
// index.html applies the saved choice before first paint, so there is no flash.

export type ThemePref = 'system' | 'light' | 'dark';
const KEY = 't2:theme';

export function getTheme(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function setTheme(pref: ThemePref): void {
  try {
    if (pref === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    /* storage blocked: still apply for this session */
  }
  if (pref === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', pref);
}
