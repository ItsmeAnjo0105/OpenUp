// 8x8 (Jitsi) call helpers, shared by 1:1 sessions and group sessions.
//
// The External API script used to be a blocking <script> in index.html, so
// every page waited for it. Now it loads only when a call card appears (in the
// background, before the user presses Join) and is cached after that.

const DOMAIN = '8x8.vc';
const SCRIPT_URL = `https://${DOMAIN}/external_api.js`;
let loading = null;

// Open the network connection to 8x8 early (DNS + TLS), so joining starts faster.
export function preconnectJitsi() {
  if (typeof document === 'undefined' || document.querySelector('link[data-jitsi-preconnect]')) return;
  for (const rel of ['preconnect', 'dns-prefetch']) {
    const l = document.createElement('link');
    l.rel = rel;
    l.href = `https://${DOMAIN}`;
    if (rel === 'preconnect') l.crossOrigin = 'anonymous';
    l.dataset.jitsiPreconnect = '1';
    document.head.appendChild(l);
  }
}

// Resolves with window.JitsiMeetExternalAPI; loads the script at most once.
export function loadJitsi() {
  if (typeof window !== 'undefined' && window.JitsiMeetExternalAPI) return Promise.resolve(window.JitsiMeetExternalAPI);
  if (loading) return loading;
  preconnectJitsi();
  loading = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCRIPT_URL;
    s.async = true;
    s.onload = () => (window.JitsiMeetExternalAPI ? resolve(window.JitsiMeetExternalAPI) : reject(new Error('Call service did not load.')));
    s.onerror = () => { loading = null; s.remove(); reject(new Error('The call service could not load. Check your internet connection or any ad blocker, then try again.')); };
    document.head.appendChild(s);
  });
  return loading;
}

export const JITSI_DOMAIN = DOMAIN;

// Audio-only, no extras: fewer features to start = a faster join.
export function callConfig({ chat = false } = {}) {
  return {
    configOverwrite: {
      startAudioOnly: true,
      startWithVideoMuted: true,
      startWithAudioMuted: false,
      disableVideo: true,
      channelLastN: 0,                 // receive no video streams
      prejoinPageEnabled: false,
      prejoinConfig: { enabled: false },
      disableDeepLinking: true,
      enableWelcomePage: false,
      disableThirdPartyRequests: true, // no gravatars / third-party calls
      analytics: { disabled: true },
      disableTileView: true,
      disableSelfView: true,
      disableReactions: true,
      disablePolls: true,
      hideConferenceSubject: true,
      enableNoisyMicDetection: false,
      toolbarButtons: chat ? ['microphone', 'hangup', 'chat'] : ['microphone', 'hangup'],
    },
    interfaceConfigOverwrite: {
      TOOLBAR_BUTTONS: chat ? ['microphone', 'hangup', 'chat'] : ['microphone', 'hangup'],
      SHOW_JITSI_WATERMARK: false,
      MOBILE_APP_PROMO: false,
    },
  };
}
