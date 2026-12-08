import { useEffect } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { syncPreferencesFromServer } from './utils/preferences';
import Settings from './pages/Settings';
import MaintenanceBanner from './components/MaintenanceBanner';
import PrivacyConsentGate from './components/PrivacyConsentGate';
import CallProvider from './calls/CallProvider';
import ConfirmHost from './components/ConfirmHost';
import ToastHost from './components/ToastHost';
import PrivacyPolicy from './pages/PrivacyPolicy';
import TermsAndConditions from './pages/TermsAndConditions';
import PrivacySettings from './pages/PrivacySettings';
import AdminPrivacy from './pages/AdminPrivacy';
import Landing from './pages/Landing';
import Login from './pages/Login';
import Signup from './pages/Signup';
import Dashboard from './pages/Dashboard';
import VoiceJournal from './pages/VoiceJournal';
import BookCounseling from './pages/BookCounseling';
import Appointments from './pages/Appointments';
import Session from './pages/Session';
import CrisisCompanion from './pages/CrisisCompanion';
import MoodTracker from './pages/MoodTracker';
import GroupSessions from './pages/GroupSessions';
import GroupSession from './pages/GroupSession';
import Assessment from './pages/Assessment';
import PsychologistDashboard from './pages/PsychologistDashboard';
import PsychologistRequests from './pages/PsychologistRequests';
import ResidentInquiries from './pages/ResidentInquiries';
import PsychologistClients from './pages/PsychologistClients';
import PsychologistClientDetail from './pages/PsychologistClientDetail';
import PsychologistGroupSessions from './pages/PsychologistGroupSessions';
import PsychologistNotes from './pages/PsychologistNotes';
import PsychologistSchedule from './pages/PsychologistSchedule';
import PsychologistReports from './pages/PsychologistReports';
import AdminHome from './pages/AdminHome';
import AdminLguAccounts from './pages/AdminLguAccounts';
import AdminSubscriptions from './pages/AdminSubscriptions';
import AdminResidents from './pages/AdminResidents';
import AdminPsychologists from './pages/AdminPsychologists';
import AdminAppointments from './pages/AdminAppointments';
import AdminCommunity from './pages/AdminCommunity';
import AdminResources from './pages/AdminResources';
import AdminAIManagement from './pages/AdminAIManagement';
import AdminReports from './pages/AdminReports';
import AdminSessionFeedback from './pages/AdminSessionFeedback';
import AdminPsychologistReports from './pages/AdminPsychologistReports';
import AdminAnnouncements from './pages/AdminAnnouncements';
import AdminSettings from './pages/AdminSettings';
import AdminProfile from './pages/AdminProfile';
import LguDashboard from './pages/LguDashboard';
import LguResidents from './pages/LguResidents';
import LguHeatmap from './pages/LguHeatmap';
import LguRiskAlerts from './pages/LguRiskAlerts';
import LguReport from './pages/LguReport';
import LguCareCredits from './pages/LguCareCredits';
import LguFunding from './pages/LguFunding';
import LguSubscription from './pages/LguSubscription';
import LguAiEffectiveness from './pages/LguAiEffectiveness';
import LguResourceAllocation from './pages/LguResourceAllocation';
import LguWellnessIndex from './pages/LguWellnessIndex';
import LguDataGovernance from './pages/LguDataGovernance';
import LguPsychologistDirectory from './pages/LguPsychologistDirectory';
import LguProfile from './pages/LguProfile';
import LguOverview from './pages/LguOverview';
import LguRiskSummary from './pages/LguRiskSummary';
import LguPrograms from './pages/LguPrograms';
import LguPersonnel from './pages/LguPersonnel';
import AccountSetup from './pages/AccountSetup';
import Messages from './pages/Messages';
import PaymentResult from './pages/PaymentResult';
import Resources from './pages/Resources';
import ResourceCategory from './pages/ResourceCategory';
import ResourceReader from './pages/ResourceReader';
import PsychologistResources from './pages/PsychologistResources';
import Community from './pages/Community';
import Notifications from './pages/Notifications';

// Verification now lives under Psychologists; old links (and their ?status=)
// still land in the right place.
function VerificationRedirect() {
  const { search } = useLocation();
  const status = new URLSearchParams(search).get('status');
  return <Navigate to={`/admin/psychologists?tab=verification${status ? `&status=${encodeURIComponent(status)}` : ''}`} replace />;
}

// Loads the signed-in user's saved language and theme (after login, and once
// per session), so preferences follow the account across devices.
function PreferencesSync() {
  const { pathname } = useLocation();
  useEffect(() => { syncPreferencesFromServer(); }, [pathname]);
  return null;
}

// The resident's plans now live in Settings; keep the old address (and any
// ?payment= return from PayMongo) working.
function SubscriptionRedirect() {
  const { search } = useLocation();
  const q = new URLSearchParams(search); q.set('section', 'subscription');
  return <Navigate to={`/settings?${q.toString()}`} replace />;
}

function App() {
  return (
    <>
      <MaintenanceBanner />
      <ConfirmHost />
      <ToastHost />
      <PreferencesSync />
      <PrivacyConsentGate>
      <CallProvider>
      <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Login />} />
      <Route path="/account-setup" element={<AccountSetup />} />
      <Route path="/signup" element={<Signup />} />
      <Route path="/privacy-policy" element={<PrivacyPolicy />} />
      <Route path="/terms" element={<TermsAndConditions />} />
      <Route path="/privacy-settings" element={<PrivacySettings />} />
      <Route path="/admin/privacy" element={<AdminPrivacy />} />
      <Route path="/dashboard" element={<Dashboard />} />
      <Route path="/voice-journal" element={<VoiceJournal />} />
      <Route path="/booking" element={<BookCounseling />} />
      <Route path="/appointments" element={<Appointments />} />
      <Route path="/session/:bookingId" element={<Session />} />
      <Route path="/crisis-companion" element={<CrisisCompanion />} />
      <Route path="/mood-tracker" element={<MoodTracker />} />
      <Route path="/group-counseling" element={<GroupSessions />} />
      <Route path="/group-session/:groupSessionId" element={<GroupSession />} />
      <Route path="/assessment" element={<Assessment />} />
      <Route path="/psychologist/dashboard" element={<PsychologistDashboard />} />
      <Route path="/psychologist/requests" element={<PsychologistRequests />} />
      <Route path="/psychologist/inquiries" element={<ResidentInquiries />} />
      {/* Old Anonymous Chats URL (still in older notifications) */}
      <Route path="/psychologist/chats" element={<Navigate to="/psychologist/inquiries" replace />} />
      <Route path="/psychologist/clients" element={<PsychologistClients />} />
      <Route path="/psychologist/clients/:residentId" element={<PsychologistClientDetail />} />
      <Route path="/psychologist/group-sessions" element={<PsychologistGroupSessions />} />
      <Route path="/psychologist/notes" element={<PsychologistNotes />} />
      <Route path="/psychologist/resources" element={<PsychologistResources />} />
      <Route path="/psychologist/schedule" element={<PsychologistSchedule />} />
      <Route path="/psychologist/reports" element={<PsychologistReports />} />
      {/* Profile now lives in Settings > My Profile (the sidebar's "Profile"). */}
      <Route path="/psychologist/profile" element={<Navigate to="/settings" replace />} />
      <Route path="/admin/dashboard" element={<AdminHome />} />
      <Route path="/admin/lgu-accounts" element={<AdminLguAccounts />} />
      <Route path="/admin/subscriptions" element={<AdminSubscriptions />} />
      <Route path="/admin/residents" element={<AdminResidents />} />
      <Route path="/admin/psychologists" element={<AdminPsychologists />} />
      <Route path="/admin/verification" element={<VerificationRedirect />} />
      <Route path="/admin/appointments" element={<AdminAppointments />} />
      <Route path="/admin/community" element={<AdminCommunity />} />
      <Route path="/admin/resources" element={<AdminResources />} />
      <Route path="/admin/ai-management" element={<AdminAIManagement />} />
      <Route path="/admin/reports" element={<AdminReports />} />
      <Route path="/admin/session-feedback" element={<AdminSessionFeedback />} />
      <Route path="/admin/psychologist-reports" element={<AdminPsychologistReports />} />
      <Route path="/admin/announcements" element={<AdminAnnouncements />} />
      <Route path="/admin/settings" element={<AdminSettings />} />
      <Route path="/admin/profile" element={<AdminProfile />} />
      <Route path="/lgu/dashboard" element={<LguDashboard />} />
      <Route path="/lgu/heatmap" element={<LguHeatmap />} />
      <Route path="/lgu/risk-alerts" element={<LguRiskAlerts />} />
      <Route path="/lgu/residents" element={<LguResidents />} />
      <Route path="/lgu/report" element={<LguReport />} />
      <Route path="/lgu/care-credits" element={<LguCareCredits />} />
      <Route path="/lgu/emergency-contacts" element={<Navigate to="/settings?section=contacts" replace />} />
      <Route path="/lgu/subscription" element={<LguSubscription />} />
      <Route path="/lgu/funding" element={<LguFunding />} />
      <Route path="/lgu/ai-effectiveness" element={<LguAiEffectiveness />} />
      <Route path="/lgu/resource-allocation" element={<LguResourceAllocation />} />
      <Route path="/lgu/wellness-index" element={<LguWellnessIndex />} />
      <Route path="/lgu/data-governance" element={<LguDataGovernance />} />
      <Route path="/lgu/psychologists" element={<LguPsychologistDirectory />} />
      <Route path="/lgu/profile" element={<LguProfile />} />
      <Route path="/lgu/overview" element={<LguOverview />} />
      <Route path="/lgu/risk-summary" element={<LguRiskSummary />} />
      <Route path="/lgu/programs" element={<LguPrograms />} />
      <Route path="/lgu/personnel" element={<LguPersonnel />} />
      <Route path="/messages" element={<Messages />} />
      <Route path="/anonymous-chat" element={<Navigate to="/messages" replace />} />
      <Route path="/payment/result" element={<PaymentResult />} />
      <Route path="/profile" element={<Navigate to="/settings" replace />} />
      <Route path="/resources" element={<Resources />} />
      <Route path="/resources/c/:slug" element={<ResourceCategory />} />
      <Route path="/resources/r/:key" element={<ResourceReader />} />
      <Route path="/community" element={<Community />} />
      <Route path="/notifications" element={<Notifications />} />
      <Route path="/settings" element={<Settings />} />
      <Route path="/resident/subscription" element={<SubscriptionRedirect />} />
      </Routes>
      </CallProvider>
      </PrivacyConsentGate>
    </>
  );
}

export default App;
