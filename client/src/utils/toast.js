// App-wide success/error messages after an action completes (rendered by ToastHost).
//   showToast('Profile saved.')   showToast('Could not save.', 'error')
export const TOAST_EVENT = 'openup:toast';

export function showToast(message, tone = 'success') {
  window.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail: { message, tone, id: Date.now() + Math.random() } }));
}
