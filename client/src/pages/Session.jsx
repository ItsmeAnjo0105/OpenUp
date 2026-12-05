import { Link, useParams } from 'react-router-dom';
import { IconArrowLeft, IconMessageCircle2 } from '@tabler/icons-react';
import Layout from '../components/Layout';
import PsychologistLayout from '../components/PsychologistLayout';
import CounselingSession from '../CounselingSession';
import ChatPanel from '../components/ChatPanel';

// Session page: the audio call and (for psychologists) the session tools on the
// left, the live chat with the other person on the right.
function Session() {
  const { bookingId } = useParams();
  const user = JSON.parse(localStorage.getItem('openup_user') || 'null');

  if (!user) return null;

  const isPsychologist = user.role === 'psychologist';
  const LayoutForRole = isPsychologist ? PsychologistLayout : Layout;

  return (
    <LayoutForRole>
      <Link
        to={isPsychologist ? '/psychologist/schedule' : '/appointments'}
        className="interactive-nav inline-flex items-center gap-1.5 text-sm text-brand-ink/60 mb-3"
      >
        <IconArrowLeft size={15} /> {isPsychologist ? 'Back to Schedule' : 'Back to My Appointments'}
      </Link>
      <h1 className="font-display text-2xl font-semibold">Counseling session</h1>
      <p className="text-sm text-brand-ink/60 mb-5">Private 1:1 session · audio only · never recorded</p>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px] items-start">
        <CounselingSession bookingId={bookingId} role={user.role} />
        <div className="bg-brand-surface rounded-2xl shadow-sm overflow-hidden lg:sticky lg:top-4">
          <p className="flex items-center gap-2 px-5 py-4 border-b border-brand-ink/10 font-medium">
            <IconMessageCircle2 size={17} className="text-brand-primary" /> Chat
          </p>
          <ChatPanel bookingId={bookingId} myRole={user.role} />
        </div>
      </div>
    </LayoutForRole>
  );
}

export default Session;
