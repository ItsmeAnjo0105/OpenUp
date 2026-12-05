import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import Layout from '../components/Layout';
import PsychologistLayout from '../components/PsychologistLayout';
import { API_URL, authHeader } from '../config';

function GroupSession() {
  const { groupSessionId } = useParams();
  const jitsiContainerRef = useRef(null);
  const [error, setError] = useState('');
  const [user] = useState(() => JSON.parse(localStorage.getItem('openup_user') || 'null'));

  useEffect(() => {
    let api;
    let disposed = false;
    // The server only issues a room token to the host or a registered resident,
    // while the room is open (15 min before the start until 3 h after).
    fetch(`${API_URL}/group-session-token/${groupSessionId}`, { headers: authHeader() })
      .then((res) => res.json().then((body) => ({ ok: res.ok, body })))
      .then(({ ok, body }) => {
        if (disposed) return;
        if (!ok) { setError(body?.error || 'This room is not available.'); return; }
        api = new window.JitsiMeetExternalAPI('8x8.vc', {
          roomName: body.room,
          jwt: body.token,
          parentNode: jitsiContainerRef.current,
          width: '100%',
          height: 500,
          configOverwrite: { disableVideo: true, startWithVideoMuted: true, startWithAudioMuted: false, startAudioOnly: true, prejoinPageEnabled: false },
          interfaceConfigOverwrite: { TOOLBAR_BUTTONS: ['microphone', 'hangup', 'chat'] },
        });
      })
      .catch(() => { if (!disposed) setError('Could not reach the server.'); });
    return () => { disposed = true; if (api) api.dispose(); };
  }, [groupSessionId]);

  if (!user) return null;
  const isHost = user.role === 'psychologist';
  const LayoutForRole = isHost ? PsychologistLayout : Layout;

  return (
    <LayoutForRole>
      <h2 className="font-display text-2xl font-semibold mb-4">Group Session</h2>
      {error ? (
        <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
          <p className="text-sm text-brand-ink/75">{error}</p>
          <Link to={isHost ? '/psychologist/group-sessions' : '/group-counseling'} className="inline-block mt-4 text-sm font-medium text-brand-primary hover:underline">Back to Group Sessions</Link>
        </div>
      ) : <div ref={jitsiContainerRef} />}
    </LayoutForRole>
  );
}

export default GroupSession;
