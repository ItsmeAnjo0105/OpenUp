// Ask for confirmation from anywhere, without holding dialog state (rendered by ConfirmHost):
//   await confirmAction({ title, message, confirmLabel, tone, onConfirm, ... })
// Resolves true once the action has run successfully, false if cancelled.
import { tr } from './i18n';

let open = null;

export function registerConfirmHost(fn) {
  open = fn;
  return () => { if (open === fn) open = null; };
}

export function confirmAction(dialog) {
  return new Promise((resolve) => {
    if (!open) { resolve(false); return; }
    open({
      ...dialog,
      onConfirm: async () => {
        const r = await dialog.onConfirm?.();
        if (!(r && typeof r === 'object' && r.error)) resolve(true);
        return r;
      },
      onCancel: () => resolve(false),
    });
  });
}

// Shared "Log out" confirmation used by every sidebar and top bar.
export function confirmLogout(doLogout) {
  return confirmAction({
    title: tr('Log Out'),
    message: tr('You will need to sign in again to use OpenUp.'),
    question: tr('Are you sure you want to log out of your OpenUp account?'),
    cancelLabel: tr('Stay Logged In'),
    confirmLabel: tr('Yes, Log Out'),
    tone: 'neutral',
    onConfirm: () => { doLogout(); },
  });
}
