import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import App from './App.jsx';

// When the server refuses a request because Privacy & Consent hasn't been given
// (code CONSENT_REQUIRED), tell PrivacyConsentGate to show the consent screen.
const nativeFetch = window.fetch.bind(window);
window.fetch = async (...args) => {
  const res = await nativeFetch(...args);
  if (res.status === 403) {
    res.clone().json()
      .then((body) => { if (body?.code === 'CONSENT_REQUIRED') window.dispatchEvent(new Event('openup:consent-changed')); })
      .catch(() => {});
  }
  return res;
};

// The login lives in localStorage, which every tab shares. When another tab
// logs in as a different account (or logs out), this tab would otherwise keep
// showing the old account's pages while sending the new account's token --
// e.g. a resident page answering "You do not have permission to do that".
// Reload so the tab always reflects the account it is actually using.
window.addEventListener('storage', (e) => {
  if (e.key === 'openup_token' || e.key === null) window.location.reload();
});

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
