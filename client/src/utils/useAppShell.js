import { useEffect } from 'react';

// Dashboards scroll inside their own <main>. While one is open, the page
// itself must not scroll too, or the browser shows two scrollbars.
export function useAppShell() {
  useEffect(() => {
    document.documentElement.classList.add('app-shell');
    return () => document.documentElement.classList.remove('app-shell');
  }, []);
}
