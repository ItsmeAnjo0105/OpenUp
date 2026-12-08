import { Link, useNavigate } from 'react-router-dom';
import LoginForm from '../components/auth/LoginForm';
import { dashboardPathForRole } from '../config';

// Standalone /login page -- same form as the landing page's login card.
function Login() {
  const navigate = useNavigate();

  const finishLogin = (data) => {
    localStorage.setItem('openup_token', data.token);
    localStorage.setItem('openup_user', JSON.stringify(data.user));
    navigate(dashboardPathForRole(data.user.role, data.user.lgu_role));
  };

  return (
    <div className="min-h-screen bg-brand-bg flex items-center justify-center px-4 sm:px-6 py-12">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-sm p-6 sm:p-8">
        <Link to="/" className="font-display text-xl font-semibold text-brand-primary">OpenUp</Link>
        <div className="mt-6">
          <LoginForm
            onLoggedIn={finishLogin}
            onNeedsGoogleProfile={(google) => navigate('/signup', { state: { google } })}
            onSignup={() => navigate('/signup')}
          />
        </div>
      </div>
    </div>
  );
}

export default Login;
