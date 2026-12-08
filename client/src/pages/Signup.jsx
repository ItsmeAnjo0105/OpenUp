import { Link, useLocation, useNavigate } from 'react-router-dom';
import RegisterFlow from '../components/auth/RegisterFlow';
import { dashboardPathForRole } from '../config';

// Standalone /signup page -- same registration flow as the landing page's
// sign-up card (email + password, details, then email verification or Google).
// /login sends Google users with no account here with state.google.
function Signup() {
  const navigate = useNavigate();
  const location = useLocation();
  const google = location.state?.google || null;

  return (
    <div className="min-h-screen bg-brand-bg flex items-center justify-center px-4 sm:px-6 py-12">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-sm p-6 sm:p-8">
        <Link to="/" className="font-display text-xl font-semibold text-brand-primary">OpenUp</Link>
        <div className="mt-6">
          <RegisterFlow
            initialGoogle={google}
            onBack={() => navigate('/')}
            onVerified={() => navigate('/', { state: { authMode: 'login' } })}
            onLoggedIn={(data) => {
              localStorage.setItem('openup_token', data.token);
              localStorage.setItem('openup_user', JSON.stringify(data.user));
              navigate(dashboardPathForRole(data.user.role, data.user.lgu_role));
            }}
          />
        </div>
        <p className="text-sm text-slate-500 mt-6 text-center">
          Already have an account?{' '}
          <Link to="/" state={{ authMode: 'login' }} className="text-teal-700 font-semibold">Log in</Link>
        </p>
      </div>
    </div>
  );
}

export default Signup;
