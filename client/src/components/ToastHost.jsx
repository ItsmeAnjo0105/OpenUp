import { useEffect, useState } from 'react';
import { IconCircleCheck, IconAlertTriangle, IconX } from '@tabler/icons-react';

import { TOAST_EVENT } from '../utils/toast';

// Shows messages sent with showToast() (utils/toast.js).
function ToastHost() {
  const [toasts, setToasts] = useState([]);

  useEffect(() => {
    const onToast = (e) => {
      const t = e.detail;
      setToasts((prev) => [...prev.slice(-2), t]);
      setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== t.id)), 4000);
    };
    window.addEventListener(TOAST_EVENT, onToast);
    return () => window.removeEventListener(TOAST_EVENT, onToast);
  }, []);

  if (!toasts.length) return null;
  return (
    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-70 flex flex-col items-center gap-2 w-[calc(100%-2rem)] max-w-md pointer-events-none" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto w-full flex items-start gap-2.5 rounded-2xl shadow-lg px-4 py-3 text-sm font-medium ${t.tone === 'error' ? 'bg-red-600 text-white' : 'bg-brand-primary text-white'}`}
        >
          {t.tone === 'error' ? <IconAlertTriangle size={18} className="shrink-0 mt-px" /> : <IconCircleCheck size={18} className="shrink-0 mt-px" />}
          <span className="flex-1">{t.message}</span>
          <button onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))} aria-label="Dismiss" className="opacity-70 hover:opacity-100"><IconX size={16} /></button>
        </div>
      ))}
    </div>
  );
}

export default ToastHost;
