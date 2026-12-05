import { useSearchParams } from 'react-router-dom';
import { IconStethoscope } from '@tabler/icons-react';
import AdminLayout from '../components/AdminLayout';
import AdminUserList from '../components/AdminUserList';
import PsychologistAdminTabs from '../components/PsychologistAdminTabs';
import AdminVerification from './AdminVerification';

// Psychologists and their license Verification on one page, as two tabs.
// ?tab=verification (with the optional ?status= filter) opens Verification.
function AdminPsychologists() {
  const [params] = useSearchParams();
  if (params.get('tab') === 'verification') {
    return <AdminVerification tabs={<PsychologistAdminTabs active="verification" />} />;
  }
  return (
    <AdminLayout>
      <AdminUserList
        title="Psychologists"
        subtitle="Every psychologist account on the platform, and their license verification."
        icon={<IconStethoscope size={22} className="text-brand-primary" />}
        fixedRole="psychologist"
        tabs={<PsychologistAdminTabs active="all" />}
      />
    </AdminLayout>
  );
}

export default AdminPsychologists;
