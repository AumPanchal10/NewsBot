import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Compass, Eye, EyeOff, KeyRound, Lock, Mail, User as UserIcon } from 'lucide-react';
import { api } from '../lib/api';
import { GoogleSignInButton } from './GoogleSignInButton';

type AuthMode = 'login' | 'register' | 'forgot' | 'reset';

interface SignInViewProps {
  hasRegisteredAccount: boolean;
  hasPassword: boolean;
  hasExistingSetup: boolean;
  savedProfile: { name: string; email: string } | null;
  authError: string | null;
  busy: boolean;
  onRegister: (payload: { name: string; email: string; password: string }) => Promise<void>;
  onPasswordLogin: (payload: { email: string; password: string }) => Promise<void>;
  onGoogleSignIn: () => Promise<void>;
}

export const SignInView: React.FC<SignInViewProps> = ({
  hasRegisteredAccount,
  hasPassword,
  hasExistingSetup,
  savedProfile,
  authError,
  busy,
  onRegister,
  onPasswordLogin,
  onGoogleSignIn,
}) => {
  const [mode, setMode] = useState<AuthMode>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('resetToken')) return 'reset';
    }
    return hasRegisteredAccount && hasPassword ? 'login' : 'register';
  });

  const [name, setName] = useState('');
  const [email, setEmail] = useState(savedProfile?.email || '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetToken, setResetToken] = useState(() => {
    if (typeof window !== 'undefined') {
      return new URLSearchParams(window.location.search).get('resetToken') || '';
    }
    return '';
  });
  const [showPassword, setShowPassword] = useState(false);
  const [localBusy, setLocalBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const tokenFromUrl = params.get('resetToken');
      if (tokenFromUrl) {
        setResetToken(tokenFromUrl);
        setMode('reset');
        params.delete('resetToken');
        const cleaned = params.toString();
        window.history.replaceState({}, '', cleaned ? `?${cleaned}` : window.location.pathname);
      }
    }
  }, []);

  useEffect(() => {
    if (!hasPassword && mode === 'login') {
      setMode('register');
    } else if (hasPassword && hasRegisteredAccount && mode === 'register' && !name && !password) {
      setMode('login');
    }
  }, [hasPassword, hasRegisteredAccount]);

  useEffect(() => {
    if (savedProfile?.email && !email && mode === 'login') {
      setEmail(savedProfile.email);
    }
  }, [savedProfile, email, mode]);

  const isBusy = busy || localBusy;

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setFormError(null);
    setInfoMessage(null);
    setPassword('');
    setConfirmPassword('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setInfoMessage(null);

    if (mode === 'forgot') {
      const cleanEmail = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
        setFormError('Please enter a valid email ID.');
        return;
      }
      setLocalBusy(true);
      try {
        const res = await api.forgotPassword(cleanEmail);
        setInfoMessage(res.message);
        setMode('reset');
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'Unable to send reset request.');
      } finally {
        setLocalBusy(false);
      }
      return;
    }

    if (mode === 'reset') {
      if (!resetToken.trim()) {
        setFormError('Enter your password reset code.');
        return;
      }
      if (password.length < 8) {
        setFormError('New password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setFormError('Password and confirmation do not match.');
        return;
      }
      setLocalBusy(true);
      try {
        const res = await api.resetPassword({ token: resetToken.trim(), newPassword: password });
        setMode('login');
        setPassword('');
        setConfirmPassword('');
        setResetToken('');
        setInfoMessage(res.message);
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'Unable to reset password.');
      } finally {
        setLocalBusy(false);
      }
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setFormError('Please enter a valid email ID.');
      return;
    }

    if (mode === 'register') {
      const cleanName = name.trim();
      if (!cleanName) {
        setFormError('Please enter your name.');
        return;
      }
      if (password.length < 8) {
        setFormError('Password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setFormError('Password and confirmation do not match.');
        return;
      }
      try {
        await onRegister({ name: cleanName, email: cleanEmail, password });
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'Unable to create account.');
      }
    } else {
      if (!password) {
        setFormError('Please enter your password.');
        return;
      }
      try {
        await onPasswordLogin({ email: cleanEmail, password });
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'Unable to sign in.');
      }
    }
  };

  return (
    <div className="flex min-h-screen flex-col justify-center bg-[#F5F7FB] px-4 py-10 text-[#182235]">
      <div className="mx-auto w-full max-w-[460px]">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[#111827] text-white">
            <Compass className="h-5 w-5 text-[#21B8D5]" />
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#182235]">
            AI Intelligence Daily
          </h1>
          <p className="mt-1.5 text-sm text-[#64748B]">
            Daily AI research, media technology, and major studio intelligence
          </p>
        </div>

        <div className="rounded-xl border border-[#E5EAF2] bg-white p-6 sm:p-8">
          <div className="mb-5">
            <h2 className="font-display text-lg font-bold text-[#182235]">
              {mode === 'register'
                ? 'Create your account to begin'
                : mode === 'forgot'
                  ? 'Reset your password'
                  : mode === 'reset'
                    ? 'Enter reset code & new password'
                    : 'Sign in with Email ID & Password'}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#64748B]">
              {mode === 'register'
                ? hasExistingSetup
                  ? 'Register your account to join an invited workspace or create your own.'
                  : 'Set up your Email ID & Password (or sign in with Google) to start onboarding.'
                : mode === 'forgot'
                  ? 'Enter your registered Email ID to receive a 15-minute password reset link.'
                  : mode === 'reset'
                    ? 'Paste the reset code from your email or workspace admin, then choose a new password.'
                    : 'Enter your registered Email ID and Password, or sign in with Google below.'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label htmlFor="signin-name" className="block text-xs font-semibold text-[#182235]">
                  Full Name
                </label>
                <div className="relative mt-1.5">
                  <UserIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                  <input
                    id="signin-name"
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Alex Rivera"
                    disabled={isBusy}
                    className="w-full rounded-lg border border-[#E5EAF2] bg-white py-2.5 pl-9 pr-3 text-sm text-[#182235] placeholder:text-[#94A3B8] focus:border-[#6558F5] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {(mode === 'login' || mode === 'register' || mode === 'forgot') && (
              <div>
                <label htmlFor="signin-email" className="block text-xs font-semibold text-[#182235]">
                  Email ID
                </label>
                <div className="relative mt-1.5">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                  <input
                    id="signin-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    disabled={isBusy}
                    className="w-full rounded-lg border border-[#E5EAF2] bg-white py-2.5 pl-9 pr-3 text-sm text-[#182235] placeholder:text-[#94A3B8] focus:border-[#6558F5] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {mode === 'reset' && (
              <div>
                <label htmlFor="reset-token" className="block text-xs font-semibold text-[#182235]">
                  Reset Code
                </label>
                <input
                  id="reset-token"
                  type="text"
                  value={resetToken}
                  onChange={(e) => setResetToken(e.target.value)}
                  placeholder="Paste reset code"
                  disabled={isBusy}
                  className="font-mono-tabular mt-1.5 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 py-2.5 text-sm text-[#182235] placeholder:text-[#94A3B8] focus:border-[#6558F5] focus:outline-none"
                />
              </div>
            )}

            {(mode === 'login' || mode === 'register' || mode === 'reset') && (
              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor="signin-password" className="block text-xs font-semibold text-[#182235]">
                    {mode === 'reset' ? 'New Password' : 'Password'}
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-xs font-medium text-[#6558F5] hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative mt-1.5">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                  <input
                    id="signin-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'login' ? 'Enter your password' : 'Minimum 8 characters'}
                    disabled={isBusy}
                    className="w-full rounded-lg border border-[#E5EAF2] bg-white py-2.5 pl-9 pr-10 text-sm text-[#182235] placeholder:text-[#94A3B8] focus:border-[#6558F5] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#94A3B8] hover:text-[#182235]"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            )}

            {(mode === 'register' || mode === 'reset') && (
              <div>
                <label htmlFor="signin-confirm-password" className="block text-xs font-semibold text-[#182235]">
                  Confirm Password
                </label>
                <div className="relative mt-1.5">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                  <input
                    id="signin-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    disabled={isBusy}
                    className="w-full rounded-lg border border-[#E5EAF2] bg-white py-2.5 pl-9 pr-3 text-sm text-[#182235] placeholder:text-[#94A3B8] focus:border-[#6558F5] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {infoMessage && (
              <div className="rounded-lg border border-[#21A67A]/40 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-[#182235]">
                {infoMessage}
              </div>
            )}

            {formError && (
              <div className="rounded-lg border border-[#DC5555]/40 bg-red-50 px-3.5 py-2.5 text-xs text-[#991B1B]">
                {formError}
              </div>
            )}

            <button
              type="submit"
              disabled={isBusy}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#6558F5] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#5446E6] disabled:opacity-60 whitespace-nowrap"
            >
              {isBusy
                ? 'Please wait…'
                : mode === 'register'
                  ? 'Create Account & Continue'
                  : mode === 'forgot'
                    ? 'Send Reset Instructions'
                    : mode === 'reset'
                      ? 'Save New Password'
                      : 'Sign In'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
            {mode === 'login' ? (
              <button
                type="button"
                onClick={() => {
                  setEmail('');
                  switchMode('register');
                }}
                className="font-medium text-[#6558F5] hover:underline"
              >
                New user? Create an account
              </button>
            ) : (
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="inline-flex items-center gap-1 font-medium text-[#6558F5] hover:underline"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Sign In
              </button>
            )}

            {mode === 'forgot' && (
              <button
                type="button"
                onClick={() => switchMode('reset')}
                className="font-medium text-[#475569] hover:text-[#182235] hover:underline"
              >
                Already have a reset code?
              </button>
            )}
          </div>

          {(mode === 'login' || mode === 'register') && (
            <>
              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-[#E5EAF2]" />
                <span className="text-[11px] font-medium uppercase tracking-wide text-[#94A3B8]">
                  Or Continue With Google
                </span>
                <div className="h-px flex-1 bg-[#E5EAF2]" />
              </div>

              <div className="flex flex-col items-center gap-2">
                <GoogleSignInButton
                  onClick={onGoogleSignIn}
                  disabled={isBusy}
                  label="Sign in with Google"
                />
                <p className="text-center text-[11px] leading-relaxed text-[#64748B]">
                  Daily AI &amp; Media updates collect automatically inside the app without Google login. Google is optional for Gmail send &amp; Google Sheets sync.
                </p>
              </div>
            </>
          )}

          {authError && (
            <div className="mt-4 rounded-lg border border-[#F2AD46]/60 bg-amber-50/70 p-3 text-xs leading-relaxed text-[#475569]">
              <div className="font-semibold text-[#92400E]">Google Sign-In Note</div>
              <p className="mt-1">{authError}</p>
            </div>
          )}
        </div>

        <div className="mt-4 flex items-center justify-center gap-1.5 text-[11px] text-[#64748B]">
          <Lock className="h-3.5 w-3.5" />
          <span>Multi-user workspaces · Role-based access · Sign out anytime</span>
        </div>
      </div>
    </div>
  );
};
