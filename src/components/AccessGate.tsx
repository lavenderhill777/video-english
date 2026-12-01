import React, { useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { CheckCircle2, KeyRound, Lock, Mail, RefreshCw } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import { redeemInviteCode } from '../lib/vocabStore';

interface AccessGateProps {
  user: User | null;
  authReady: boolean;
  checkingAccess: boolean;
  hasAccess: boolean;
  initialInviteCode?: string;
  onAccessGranted: () => Promise<void> | void;
  onUserReloaded: () => Promise<void> | void;
}

function formatAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  const msg = err instanceof Error ? err.message : String(err);

  switch (code) {
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not enabled yet in Firebase Console. Ask the owner to enable Email/Password under Authentication → Sign-in method, or continue with Google.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password. Double-check your details or reset your password.';
    case 'auth/email-already-in-use':
      return 'An account already exists with this email. Switch to Sign in instead.';
    case 'auth/weak-password':
      return 'Please choose a password with at least 6 characters.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a minute and try again.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return '';
    default:
      return msg || 'Authentication failed. Please try again.';
  }
}

const BrandHeader: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  return (
    <div className="text-center select-none">
      <div className="space-y-1.5">
        <div
          dir="ltr"
          className={`font-sans font-bold text-teal-600 leading-none ${
            compact ? 'text-2xl sm:text-3xl' : 'text-3xl sm:text-4xl'
          }`}
        >
          كَلِمَة
        </div>
        <div
          className={`font-display font-bold tracking-tight leading-tight ${
            compact ? 'text-3xl sm:text-4xl' : 'text-4xl sm:text-[44px]'
          }`}
        >
          <span className="text-slate-900">Video</span>
          <span className="text-teal-600">English</span>
        </div>
        <p
          className={`italic text-slate-700 ${
            compact ? 'text-sm' : 'text-base sm:text-lg'
          }`}
        >
          From subtitles to fluency.
        </p>
      </div>

      {!compact && (
        <div className="mt-4 pt-4 border-t border-slate-200 space-y-1">
          <div className="text-base sm:text-lg font-medium text-slate-900">
            Watch · Click · Save · Learn
          </div>
          <p className="text-xs sm:text-sm text-slate-500">
            Turn everything you watch into an English lesson.
          </p>
        </div>
      )}
    </div>
  );
};

export const AccessGate: React.FC<AccessGateProps> = ({
  user,
  authReady,
  checkingAccess,
  hasAccess,
  initialInviteCode = '',
  onAccessGranted,
  onUserReloaded,
}) => {
  const [emailMode, setEmailMode] = useState<'signin' | 'signup'>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [inviteCode, setInviteCode] = useState(initialInviteCode);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  useEffect(() => {
    if (initialInviteCode && !inviteCode) {
      setInviteCode(initialInviteCode);
    }
  }, [initialInviteCode, inviteCode]);

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const formatted = formatAuthError(err);
      if (formatted) setError(formatted);
    } finally {
      setBusy(false);
    }
  };

  const handleEmailAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);

    try {
      const trimmedEmail = email.trim();
      if (emailMode === 'signup') {
        const cred = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
        if (displayName.trim()) {
          await updateProfile(cred.user, { displayName: displayName.trim().slice(0, 120) });
        }
        await sendEmailVerification(cred.user);
        setNotice(
          `Verification link sent to ${trimmedEmail}. Click the link in your email, then press "I've Verified My Email".`
        );
      } else {
        await signInWithEmailAndPassword(auth, trimmedEmail, password);
      }
    } catch (err) {
      const formatted = formatAuthError(err);
      if (formatted) setError(formatted);
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordReset = async () => {
    if (!email.trim()) {
      setError('Enter your email above first to receive a password reset link.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setNotice(`Password reset link sent to ${email.trim()}.`);
    } catch (err) {
      const formatted = formatAuthError(err);
      if (formatted) setError(formatted);
    } finally {
      setBusy(false);
    }
  };

  const handleResendVerification = async () => {
    if (!user) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await sendEmailVerification(user);
      setNotice(`Verification email resent to ${user.email}. Check your inbox and spam folder.`);
    } catch (err) {
      const formatted = formatAuthError(err);
      if (formatted) setError(formatted);
    } finally {
      setBusy(false);
    }
  };

  const handleCheckVerified = async () => {
    if (!user) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await user.reload();
      await user.getIdToken(true);
      await onUserReloaded();
      if (!auth.currentUser?.emailVerified) {
        setError('Your email is not verified yet. Open the verification link in your email first.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not refresh verification state.');
    } finally {
      setBusy(false);
    }
  };

  const handleRedeemInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setInviteBusy(true);
    setInviteError(null);
    try {
      await redeemInviteCode(user, inviteCode);
      await onAccessGranted();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
        setInviteError(
          'That invite code is invalid or disabled. Double-check the code with the owner.'
        );
      } else {
        setInviteError(msg || 'Could not redeem that invite code.');
      }
    } finally {
      setInviteBusy(false);
    }
  };

  const handleSignOutClick = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await signOut(auth);
    } finally {
      setBusy(false);
    }
  };

  if (!authReady || (user && user.emailVerified && checkingAccess && !hasAccess)) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 max-w-sm w-full text-center space-y-2.5">
          <div className="w-8 h-8 rounded-full bg-teal-50 text-teal-700 flex items-center justify-center mx-auto">
            <RefreshCw className="w-4 h-4 animate-spin" />
          </div>
          <h1 className="text-base font-semibold text-slate-900">Checking Private Access</h1>
          <p className="text-xs text-slate-600">Verifying your VideoEnglish session...</p>
        </div>
      </div>
    );
  }

  // Case 1: Signed in, email NOT verified yet
  if (user && !user.emailVerified) {
    return (
      <div className="min-h-[65vh] flex items-center justify-center py-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 max-w-md w-full space-y-4">
          <BrandHeader compact />
          <div className="border-t border-slate-100 pt-4 flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <Mail className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-slate-900">Verify your email</h1>
              <p className="text-xs text-slate-600 mt-0.5">
                Verification link sent to{' '}
                <span className="font-semibold text-slate-900">{user.email}</span>.
              </p>
            </div>
          </div>

          {notice && (
            <div className="bg-teal-50 border border-teal-200 text-teal-900 rounded-lg p-2.5 text-xs">
              {notice}
            </div>
          )}
          {error && (
            <div className="bg-rose-50 border border-rose-200 text-rose-900 rounded-lg p-2.5 text-xs">
              {error}
            </div>
          )}

          <div className="space-y-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCheckVerified()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors disabled:opacity-60"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{busy ? 'Checking...' : "I've Verified My Email"}</span>
            </button>
            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleResendVerification()}
                className="text-xs font-medium text-teal-700 hover:text-teal-900"
              >
                Resend email
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSignOutClick()}
                className="text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                Use another account
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Case 2: Signed in & verified, waiting for allowlist or invite code
  if (user && user.emailVerified && !hasAccess) {
    return (
      <div className="min-h-[65vh] flex items-center justify-center py-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 max-w-md w-full space-y-4">
          <BrandHeader compact />

          <div className="border-t border-slate-100 pt-4 flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-slate-900">Private Invite Required</h1>
              <p className="text-xs text-slate-600 mt-0.5">
                Signed in as <span className="font-semibold text-slate-900">{user.email}</span>.
              </p>
            </div>
          </div>

          <form onSubmit={handleRedeemInvite} className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
            <label htmlFor="invite-code-input" className="block text-xs font-semibold text-slate-800">
              Enter Invite Code
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  id="invite-code-input"
                  type="text"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder="e.g. KALIMA-2026"
                  autoComplete="off"
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
              <button
                type="submit"
                disabled={inviteBusy || !inviteCode.trim()}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                {inviteBusy ? 'Unlocking...' : 'Unlock'}
              </button>
            </div>
            {inviteError && <p className="text-xs text-rose-700 font-medium">{inviteError}</p>}
          </form>

          <div className="flex items-center justify-between gap-2 pt-1 text-xs">
            <button
              type="button"
              disabled={checkingAccess}
              onClick={() => void onAccessGranted()}
              className="inline-flex items-center gap-1.5 font-semibold text-teal-700 hover:text-teal-900"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingAccess ? 'animate-spin' : ''}`} />
              <span>Re-check Allowlist</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSignOutClick()}
              className="font-medium text-slate-500 hover:text-slate-900"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Case 3: Not signed in yet — Large Branding showcase + compact Sign-In section
  return (
    <div className="min-h-[72vh] flex items-center justify-center py-4">
      <div className="bg-white border border-slate-200 rounded-2xl px-6 py-7 sm:px-10 sm:py-8 max-w-[520px] w-full space-y-6">
        {/* Branding Header */}
        <BrandHeader />

        {/* Compact Sign-In Section */}
        <div className="border-t border-slate-100 pt-5 max-w-[320px] mx-auto w-full space-y-3">
          {initialInviteCode && (
            <div className="bg-teal-50 border border-teal-200 text-teal-900 rounded-lg px-3 py-2 text-[11px] text-center">
              Invite code <span className="font-mono font-semibold">{initialInviteCode}</span> ready — sign in to unlock.
            </div>
          )}

          {notice && (
            <div className="bg-teal-50 border border-teal-200 text-teal-900 rounded-lg px-3 py-2 text-xs">
              {notice}
            </div>
          )}
          {error && (
            <div className="bg-rose-50 border border-rose-200 text-rose-900 rounded-lg px-3 py-2 text-xs">
              {error}
            </div>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleGoogleSignIn()}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors disabled:opacity-60"
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
            <span>Continue with Google</span>
          </button>

          <div className="relative flex items-center">
            <div className="flex-grow border-t border-slate-200" />
            <span className="px-2.5 text-[11px] text-slate-400">or any email</span>
            <div className="flex-grow border-t border-slate-200" />
          </div>

          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-100 rounded-lg text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => {
                  setEmailMode('signin');
                  setError(null);
                  setNotice(null);
                }}
                className={`py-1 rounded-md transition-colors ${
                  emailMode === 'signin' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmailMode('signup');
                  setError(null);
                  setNotice(null);
                }}
                className={`py-1 rounded-md transition-colors ${
                  emailMode === 'signup' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Create account
              </button>
            </div>

            <form onSubmit={handleEmailAuthSubmit} className="space-y-2">
              {emailMode === 'signup' && (
                <input
                  id="auth-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Your name"
                  aria-label="Your name"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              )}

              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                aria-label="Email address"
                autoComplete="email"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />

              <input
                id="auth-password"
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (6+ characters)"
                aria-label="Password"
                autoComplete={emailMode === 'signup' ? 'new-password' : 'current-password'}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />

              <div className="flex items-center justify-between gap-2 pt-0.5">
                {emailMode === 'signin' ? (
                  <button
                    type="button"
                    onClick={() => void handlePasswordReset()}
                    className="text-[11px] font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap"
                  >
                    Forgot password?
                  </button>
                ) : (
                  <span className="text-[11px] text-slate-400">Email verification required</span>
                )}
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
                >
                  {busy ? 'Wait...' : emailMode === 'signup' ? 'Create account' : 'Sign in'}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};
