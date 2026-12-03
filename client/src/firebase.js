// Firebase is used only for "Sign up / Log in with Google". The app's own
// login (JWT) still comes from our server, which verifies the Google ID token.
// Configure with VITE_FIREBASE_* in client/.env (and in Vercel's settings).
import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const googleConfigured = Boolean(config.apiKey && config.authDomain && config.projectId && config.appId);

let auth = null;
function getFirebaseAuth() {
  if (!auth) auth = getAuth(initializeApp(config));
  return auth;
}

// Opens Google's account chooser and returns a Firebase ID token for our
// server to verify. Throws { cancelled: true } if the user closes the popup.
export async function getGoogleIdToken() {
  if (!googleConfigured) throw new Error('Google sign-in is not set up yet.');
  const a = getFirebaseAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const result = await signInWithPopup(a, provider);
    const token = await result.user.getIdToken();
    await signOut(a); // our server issues the OpenUp session; don't keep a Firebase one
    return token;
  } catch (err) {
    if (['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(err?.code)) {
      const e = new Error('cancelled'); e.cancelled = true; throw e;
    }
    if (err?.code === 'auth/popup-blocked') throw new Error('Your browser blocked the Google window. Allow pop-ups for this site and try again.', { cause: err });
    if (err?.code === 'auth/unauthorized-domain') throw new Error('This website is not yet allowed in Firebase (Authorized domains).', { cause: err });
    throw new Error('Google sign-in failed. Please try again.', { cause: err });
  }
}
