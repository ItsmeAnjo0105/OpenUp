import { IconAlertTriangle, IconClipboardCheck, IconInfoCircle, IconCircleCheck, IconClock } from '@tabler/icons-react';

// Shared look for the five notification categories: subtle tints, one icon each.
export const CATEGORY = {
  urgent: { label: 'Urgent', icon: IconAlertTriangle, tile: 'bg-red-50 text-red-600', pill: 'bg-red-50 text-red-700' },
  action_required: { label: 'Action required', icon: IconClipboardCheck, tile: 'bg-amber-50 text-amber-700', pill: 'bg-amber-50 text-amber-800' },
  update: { label: 'Update', icon: IconInfoCircle, tile: 'bg-brand-primary/10 text-brand-primary', pill: 'bg-brand-primary/10 text-brand-primary' },
  success: { label: 'Success', icon: IconCircleCheck, tile: 'bg-emerald-50 text-emerald-700', pill: 'bg-emerald-50 text-emerald-800' },
  reminder: { label: 'Reminder', icon: IconClock, tile: 'bg-sky-50 text-sky-700', pill: 'bg-sky-50 text-sky-800' },
};
export const categoryOf = (n) => CATEGORY[n?.category] || CATEGORY.update;

// Only in-app paths are followed from a notification.
export const safeLink = (link) => (typeof link === 'string' && /^\/[a-z0-9]/i.test(link) && !link.startsWith('//') ? link : null);

export function whenLabel(iso) {
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return 'Just now';
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400 && new Date().toDateString() === d.toDateString()) return d.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
  return d.toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
