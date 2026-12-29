import { useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  BarChart3,
  Eye,
  EyeOff,
  Lock,
  Mail,
  ShieldCheck,
  User,
  Wrench,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { NoticeBanner } from '../components/UiPrimitives';
import type { AuthUser } from '../types';

type AuthMode = 'login' | 'signup';

interface AuthResponse {
  token: string;
  user: AuthUser;
}

export function AuthPage({
  onAuthenticated,
}: {
  onAuthenticated: (auth: AuthResponse) => void;
}) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [hasUsers, setHasUsers] = useState<boolean | null>(null);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<{ has_users: boolean }>('/api/auth/status')
      .then((res) => {
        if (!active) return;
        setHasUsers(res.has_users);
        if (!res.has_users) {
          setMode('signup');
        }
      })
      .catch(() => {
        if (active) setHasUsers(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
    setShowPassword(false);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Enter a valid email address.');
      return;
    }

    if (mode === 'signup') {
      if (fullName.trim().length < 2) {
        setError('Full name must be at least 2 characters.');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    } else if (!password) {
      setError('Enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = mode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
      const payload =
        mode === 'signup'
          ? { full_name: fullName.trim(), email: trimmedEmail, password }
          : { email: trimmedEmail, password };

      const result = await apiRequest<AuthResponse>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onAuthenticated(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex bg-[#f4f7fb] text-[#0f2040]">
      {/* Brand Panel (Desktop) */}
      <div className="hidden lg:flex lg:w-[46%] xl:w-[44%] bg-sidebar-industrial text-white p-10 xl:p-14 flex-col justify-between relative overflow-hidden">
        <div
          className="absolute -right-24 -top-24 w-80 h-80 rounded-full bg-cyan-400/10 blur-3xl pointer-events-none"
          aria-hidden="true"
        />
        <div
          className="absolute -left-20 -bottom-24 w-80 h-80 rounded-full bg-blue-500/15 blur-3xl pointer-events-none"
          aria-hidden="true"
        />

        <div className="relative z-10">
          <p className="text-[22px] font-extrabold tracking-tight leading-tight">
            Workshop <span className="text-cyan-300">ML-10</span>
          </p>
          <p className="text-xs text-blue-200/90 mt-1">
            Predictive Maintenance &amp; Failure Forecasting Suite
          </p>
        </div>

        <div className="relative z-10 space-y-6 max-w-md">
          <div>
            <h1 className="text-[30px] xl:text-[34px] font-extrabold leading-tight tracking-tight">
              Forecast equipment faults before downtime happens.
            </h1>
            <p className="text-sm text-blue-100/85 mt-3 leading-relaxed">
              Sign in to access your workshop inventory, full 10,000-row AI4I 2020 dataset, trained machine learning models, risk alerts, and inspection schedules.
            </p>
          </div>

          <ul className="space-y-3.5 pt-2">
            <li className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center shrink-0 mt-0.5">
                <Activity className="w-4 h-4 text-cyan-300" aria-hidden="true" />
              </div>
              <div>
                <p className="text-[13px] font-semibold text-white">Real-time failure scoring</p>
                <p className="text-xs text-blue-200/80">
                  Estimate failure probability with sensor-level feature contributions.
                </p>
              </div>
            </li>
            <li className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center shrink-0 mt-0.5">
                <BarChart3 className="w-4 h-4 text-cyan-300" aria-hidden="true" />
              </div>
              <div>
                <p className="text-[13px] font-semibold text-white">Leakage-free ML comparison</p>
                <p className="text-xs text-blue-200/80">
                  Compare Tool-Wear Baseline, Random Forest, and Gradient Boosting runs.
                </p>
              </div>
            </li>
            <li className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center shrink-0 mt-0.5">
                <Wrench className="w-4 h-4 text-cyan-300" aria-hidden="true" />
              </div>
              <div>
                <p className="text-[13px] font-semibold text-white">Audit-tracked maintenance</p>
                <p className="text-xs text-blue-200/80">
                  Coordinate technician capacity, risk alerts, and service records.
                </p>
              </div>
            </li>
          </ul>
        </div>

        <div className="relative z-10 flex items-center gap-2 text-xs text-blue-200/80">
          <ShieldCheck className="w-4 h-4 text-cyan-300 shrink-0" aria-hidden="true" />
          <span>Protected workspace with salted password hashing and active session checks.</span>
        </div>
      </div>

      {/* Authentication Form Panel */}
      <div className="flex-1 flex flex-col justify-center items-center px-5 py-10 sm:px-8">
        <div className="w-full max-w-[420px]">
          {/* Mobile Brand Lockup */}
          <div className="lg:hidden text-center mb-7">
            <p className="text-[22px] font-extrabold text-[#0f2040] tracking-tight">
              Workshop <span className="text-sky-600">ML-10</span>
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Predictive Maintenance &amp; Failure Forecasting Suite
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl shadow-[0_8px_30px_rgba(15,32,64,0.06)] p-7 sm:p-8">
            <div className="mb-6">
              <h2 className="text-[22px] font-extrabold text-[#0f2040] tracking-tight">
                {mode === 'login' ? 'Sign in to your account' : 'Create your account'}
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                {mode === 'login'
                  ? 'Enter your credentials to open the workshop dashboard.'
                  : hasUsers === false
                    ? 'No accounts exist yet. Your first account will be granted Admin access.'
                    : 'Register a new Engineer account to access predictions and records.'}
              </p>
            </div>

            {/* Segmented Mode Switch */}
            <div className="grid grid-cols-2 p-1 bg-[#e8eef7] rounded-xl gap-1 mb-6">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`py-2 text-xs font-semibold rounded-[9px] transition-all duration-150 ${
                  mode === 'login'
                    ? 'bg-white text-[#0f2040] shadow-[0_1px_3px_rgba(15,32,64,0.1)]'
                    : 'text-slate-600 hover:text-[#0f2040]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => switchMode('signup')}
                className={`py-2 text-xs font-semibold rounded-[9px] transition-all duration-150 ${
                  mode === 'signup'
                    ? 'bg-white text-[#0f2040] shadow-[0_1px_3px_rgba(15,32,64,0.1)]'
                    : 'text-slate-600 hover:text-[#0f2040]'
                }`}
              >
                Create Account
              </button>
            </div>

            {error && (
              <div className="mb-5">
                <NoticeBanner tone="danger">{error}</NoticeBanner>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              {mode === 'signup' && (
                <label className="block">
                  <span className="text-xs font-semibold text-slate-700">Full Name</span>
                  <div className="relative mt-1.5">
                    <User
                      className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      name="full_name"
                      autoComplete="name"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g. Arjun Mehta"
                      className="w-full pl-9 pr-3 py-2.5 text-sm bg-white border border-slate-300 rounded-xl text-[#0f2040] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-sky-500"
                    />
                  </div>
                </label>
              )}

              <label className="block">
                <span className="text-xs font-semibold text-slate-700">Email Address</span>
                <div className="relative mt-1.5">
                  <Mail
                    className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="email"
                    name="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@workshop.com"
                    className="w-full pl-9 pr-3 py-2.5 text-sm bg-white border border-slate-300 rounded-xl text-[#0f2040] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-sky-500"
                  />
                </div>
              </label>

              <label className="block">
                <span className="text-xs font-semibold text-slate-700">Password</span>
                <div className="relative mt-1.5">
                  <Lock
                    className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    name="password"
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'signup' ? 'At least 8 characters' : 'Enter your password'}
                    className="w-full pl-9 pr-10 py-2.5 text-sm bg-white border border-slate-300 rounded-xl text-[#0f2040] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-sky-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 rounded-md"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>

              {mode === 'signup' && (
                <label className="block">
                  <span className="text-xs font-semibold text-slate-700">Confirm Password</span>
                  <div className="relative mt-1.5">
                    <Lock
                      className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      name="confirm_password"
                      autoComplete="new-password"
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your password"
                      className="w-full pl-9 pr-3 py-2.5 text-sm bg-white border border-slate-300 rounded-xl text-[#0f2040] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-sky-500"
                    />
                  </div>
                </label>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 text-sm font-semibold rounded-xl btn-primary-gradient shadow-[0_4px_14px_rgba(37,99,235,0.25)] disabled:opacity-60 transition-opacity mt-2"
              >
                {submitting
                  ? mode === 'signup'
                    ? 'Creating account...'
                    : 'Signing in...'
                  : mode === 'signup'
                    ? 'Create Account'
                    : 'Sign In'}
              </button>
            </form>

            <p className="text-xs text-slate-500 text-center mt-5">
              {mode === 'login' ? (
                <>
                  New to Workshop ML-10?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('signup')}
                    className="font-semibold text-sky-700 hover:text-sky-800"
                  >
                    Create an account
                  </button>
                </>
              ) : (
                <>
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="font-semibold text-sky-700 hover:text-sky-800"
                  >
                    Sign in
                  </button>
                </>
              )}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
