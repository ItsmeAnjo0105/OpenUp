import { useEffect, useSyncExternalStore } from 'react';
import {
  IconArticle, IconBook2, IconFileTypePdf, IconHeadphones, IconMovie, IconActivity, IconQuote, IconExternalLink,
} from '@tabler/icons-react';
import { API_URL, authHeader } from '../config';
import { showToast } from './toast';

// What each resource type is called, how it looks, and what its main action says.
export const TYPE_META = {
  article: { label: 'Article', Icon: IconArticle, action: 'Read More' },
  guide: { label: 'Guide', Icon: IconBook2, action: 'Read More' },
  pdf: { label: 'PDF', Icon: IconFileTypePdf, action: 'View & Download' },
  audio: { label: 'Audio', Icon: IconHeadphones, action: 'Listen' },
  video: { label: 'Video', Icon: IconMovie, action: 'Watch' },
  activity: { label: 'Activity', Icon: IconActivity, action: 'Start Activity' },
  story: { label: 'Story', Icon: IconQuote, action: 'Read More' },
  link: { label: 'Link', Icon: IconExternalLink, action: 'Read More' },
};
export const typeMeta = (t) => TYPE_META[t] || TYPE_META.article;
export const resourceKey = (r) => r.slug || r.resource_id;
export const resourcePath = (r) => `/resources/r/${encodeURIComponent(resourceKey(r))}`;
export const isInternal = (url) => typeof url === 'string' && url.startsWith('/');

export async function getJson(path, opts = {}) {
  try {
    const res = await fetch(`${API_URL}${path}`, { ...opts, headers: { ...authHeader(), ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}) } });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { data } : { error: data?.error || 'Something went wrong.', status: res.status };
  } catch {
    return { error: 'Could not reach the server.' };
  }
}

// ---- Saved resources: one shared store, so every card and page agrees. ----
let state = { loaded: false, loading: false, unavailable: '', list: [] };
const listeners = new Set();
const emit = (next) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };

// Tied to the signed-in account: a different login starts from a fresh list.
let owner = null;
export async function loadBookmarks(force = false) {
  const who = authHeader().Authorization || null;
  if (who !== owner) { owner = who; state = { loaded: false, loading: false, unavailable: '', list: [] }; }
  if (!who) return;
  if (state.loading || (state.loaded && !force)) return;
  emit({ loading: true });
  const { data, error, status } = await getJson('/resources/bookmarks');
  if (error) emit({ loading: false, loaded: true, unavailable: status === 503 ? 'Saving resources will be available soon.' : error });
  else emit({ loading: false, loaded: true, unavailable: '', list: data });
}

export async function toggleBookmark(resource) {
  const saved = state.list.some((r) => r.resource_id === resource.resource_id);
  const before = state.list;
  emit({ list: saved ? before.filter((r) => r.resource_id !== resource.resource_id) : [{ ...resource, saved_at: new Date().toISOString() }, ...before] });
  const { error } = await getJson(`/resources/${resource.resource_id}/bookmark`, { method: saved ? 'DELETE' : 'POST' });
  if (error) {
    emit({ list: before });
    showToast(error, 'error');
    return;
  }
  showToast(saved ? 'Removed from your saved resources.' : 'Saved to your resources.');
}

export function useBookmarks() {
  const snap = useSyncExternalStore(subscribe, () => state);
  useEffect(() => { loadBookmarks(); }, []);
  return {
    ...snap,
    isSaved: (r) => snap.list.some((x) => x.resource_id === r?.resource_id),
    toggle: toggleBookmark,
  };
}
