import { useSyncExternalStore } from 'react';
import { API_URL } from '../config';

// Per-user display preferences: theme (light | dark | system) and language
// (en | fil | ceb). Saved on the account (PUT /users/me/preferences) so they
// follow the user across devices and survive logging out and back in; also
// cached in localStorage so the page paints in the right theme before the
// server answers.

export const THEMES = ['light', 'dark', 'system'];
export const LANGUAGES = [
  { code: 'en', label: 'English', native: 'English' },
  { code: 'fil', label: 'Filipino', native: 'Filipino' },
  { code: 'ceb', label: 'Cebuano', native: 'Bisaya / Cebuano' },
];
const HTML_LANG = { en: 'en', fil: 'fil', ceb: 'ceb' };

const read = (k, fallback, allowed) => {
  try { const v = localStorage.getItem(k); return allowed.includes(v) ? v : fallback; } catch { return fallback; }
};
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };

let state = {
  theme: read('openup_theme', 'system', THEMES),
  language: read('openup_language', 'en', LANGUAGES.map((l) => l.code)),
};
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
const getState = () => state;

const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
export const resolvedTheme = (theme = state.theme) => (theme === 'system' ? (media?.matches ? 'dark' : 'light') : theme);

function applyToDocument() {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = resolvedTheme();
  document.documentElement.lang = HTML_LANG[state.language] || 'en';
}
media?.addEventListener?.('change', () => { if (state.theme === 'system') { applyToDocument(); emit(); } });
applyToDocument();

function setLocal(patch) {
  state = { ...state, ...patch };
  if (patch.theme) write('openup_theme', patch.theme);
  if (patch.language) write('openup_language', patch.language);
  applyToDocument();
  emit();
}

// Change a preference: applied right away, then saved to the account.
// Returns { error } if saving failed (the change still applies on this device).
export async function savePreferences(patch) {
  const before = state;
  setLocal(patch);
  if (!localStorage.getItem('openup_token')) return {};
  try {
    const res = await fetch(`${API_URL}/users/me/preferences`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      if (res.status !== 503) setLocal({ theme: before.theme, language: before.language });
      return { error: d.error || 'Could not save your preference.' };
    }
    return {};
  } catch {
    return { error: 'Saved on this device only — could not reach the server.' };
  }
}

// Load the signed-in user's saved preferences (after login / on app start).
let syncedToken = null;
export async function syncPreferencesFromServer() {
  const token = localStorage.getItem('openup_token');
  if (!token || token === syncedToken) return;
  syncedToken = token;
  try {
    const res = await fetch(`${API_URL}/users/me/preferences`);
    if (!res.ok) return;
    const d = await res.json();
    if (d.available === false) return; // not stored on the server yet: keep this device's choice
    const patch = {};
    if (THEMES.includes(d.theme)) patch.theme = d.theme;
    if (LANGUAGES.some((l) => l.code === d.language)) patch.language = d.language;
    if (Object.keys(patch).length) setLocal(patch);
  } catch { /* keep the cached choice */ }
}

export function usePreferences() {
  return useSyncExternalStore(subscribe, getState, getState);
}
export const currentLanguage = () => state.language;
