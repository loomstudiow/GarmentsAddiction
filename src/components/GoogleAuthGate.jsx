import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  WifiOff,
  Loader2,
  Lock,
  Laptop,
  LogOut,
  AlertTriangle
} from 'lucide-react';
import {
  GOOGLE_CLIENT_ID,
  ADMIN_CONTACT_EMAIL
} from '../config/authConfig';
import {
  loadGoogleIdentityScript,
  authenticateWithGoogleCredential,
  restoreAndVerifyOnlineSession,
  getFastCachedSession,
  clearAuthSession,
  computeDeviceSignature
} from '../utils/googleAuth';

const AuthContext = createContext({
  user: null,
  deviceCode: '',
  signOut: () => {}
});

export function useGoogleAuth() {
  return useContext(AuthContext);
}

export function GoogleAuthGate({ children }) {
  const [authState, setAuthState] = useState(() => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { status: 'offline', deviceCode: '' };
    }
    const fast = getFastCachedSession();
    if (fast) {
      return {
        status: 'authenticated',
        session: fast,
        deviceCode: fast.deviceCode || ''
      };
    }
    return { status: 'checking', deviceCode: '' };
  });
  const [errorMsg, setErrorMsg] = useState('');
  const [isSigningIn, setIsSigningIn] = useState(false);
  const googleBtnRef = useRef(null);

  const checkSession = async (backgroundOnly = false) => {
    if (!backgroundOnly) {
      setAuthState((prev) => ({ ...prev, status: 'checking' }));
    }
    try {
      const result = await restoreAndVerifyOnlineSession();
      setAuthState(result);
      if (result.error) setErrorMsg(result.error);
    } catch (err) {
      const sys = await computeDeviceSignature().catch(() => ({ deviceCode: '' }));
      setAuthState({ status: 'unauthenticated', ...sys });
    }
  };

  useEffect(() => {
    const hasFastSession = authState.status === 'authenticated';
    checkSession(hasFastSession);
    const handleOnline = () => {
      checkSession(false);
    };
    const handleOffline = () => {
      clearAuthSession();
      setAuthState((prev) => ({ ...prev, status: 'offline' }));
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Render official Google Identity Services Sign-In button when unauthenticated
  useEffect(() => {
    if (authState.status !== 'unauthenticated' || !GOOGLE_CLIENT_ID) return;
    let cancelled = false;

    loadGoogleIdentityScript()
      .then((google) => {
        if (cancelled || !google?.accounts?.id || !googleBtnRef.current) return;
        google.accounts.id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: async (response) => {
            if (!response?.credential) return;
            setIsSigningIn(true);
            setErrorMsg('');
            try {
              const session = await authenticateWithGoogleCredential(response.credential);
              setAuthState({
                status: 'authenticated',
                session,
                deviceCode: session.deviceCode
              });
            } catch (err) {
              const msg = err?.message || 'Access denied. Contact admin.';
              setErrorMsg(msg);
              if (err?.code === 'RESELL_BLOCKED' || err?.code === 'ACCESS_DENIED') {
                setAuthState((prev) => ({
                  ...prev,
                  status: 'blocked',
                  error: msg,
                  code: err.code
                }));
              }
            } finally {
              setIsSigningIn(false);
            }
          }
        });

        googleBtnRef.current.innerHTML = '';
        google.accounts.id.renderButton(googleBtnRef.current, {
          theme: 'filled_black',
          size: 'large',
          type: 'standard',
          shape: 'pill',
          text: 'signin_with',
          width: 300
        });
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(err?.message || 'Failed to load Google Sign-In');
      });

    return () => {
      cancelled = true;
    };
  }, [authState.status]);

  const handleSignOut = async () => {
    clearAuthSession();
    setErrorMsg('');
    const sys = await computeDeviceSignature().catch(() => ({ deviceCode: '' }));
    setAuthState({ status: 'unauthenticated', ...sys });
  };

  if (authState.status === 'checking') {
    return (
      <div className="min-h-screen w-full bg-gray-50 dark:bg-[#0d0e13] text-gray-900 dark:text-white flex flex-col items-center justify-center p-6">
        <div className="w-12 h-12 rounded-2xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center mb-4">
          <Loader2 className="size-6 text-brand-600 dark:text-brand-400 animate-spin" />
        </div>
        <p className="text-sm font-bold tracking-wide">Verifying Google Access...</p>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Checking Drive permission &amp; device session</p>
      </div>
    );
  }

  if (authState.status === 'offline') {
    return (
      <div className="min-h-screen w-full bg-gray-50 dark:bg-[#0d0e13] text-gray-900 dark:text-white flex items-center justify-center p-5">
        <div className="w-full max-w-md rounded-3xl border border-amber-500/35 bg-white dark:bg-[#151720] p-7 shadow-2xl space-y-4 text-center">
          <div className="size-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mx-auto">
            <WifiOff className="size-6 text-amber-600 dark:text-amber-400" />
          </div>
          <h1 className="text-lg font-extrabold">Internet Connection Required</h1>
          <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
            GarmentsAddiction is an online studio protected by Google Sign-In. Connect to the internet to verify your access.
          </p>
          <button
            type="button"
            onClick={checkSession}
            className="w-full py-2.5 px-4 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-xs font-bold transition-colors"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  if (authState.status === 'authenticated' && authState.session?.user) {
    return (
      <AuthContext.Provider
        value={{
          user: authState.session.user,
          deviceCode: authState.session.deviceCode || authState.deviceCode || '',
          signOut: handleSignOut
        }}
      >
        {children}
      </AuthContext.Provider>
    );
  }

  if (authState.status === 'blocked') {
    return (
      <div className="min-h-screen w-full bg-gray-50 dark:bg-[#0d0e13] text-gray-900 dark:text-white flex items-center justify-center p-5">
        <div className="w-full max-w-md rounded-3xl border border-red-500/35 bg-white dark:bg-[#151720] p-7 shadow-2xl space-y-5">
          <div className="flex items-center gap-3">
            <div className="size-12 rounded-2xl bg-red-500/15 border border-red-500/30 flex items-center justify-center shrink-0">
              <ShieldAlert className="size-6 text-red-500 dark:text-red-400" />
            </div>
            <div>
              <span className="inline-block text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded bg-red-500/15 text-red-600 dark:text-red-300 mb-1">
                Access Denied
              </span>
              <h1 className="text-base font-extrabold leading-tight">
                {authState.code === 'RESELL_BLOCKED'
                  ? 'Resell not allowed, contact admin.'
                  : 'Unauthorized Google Account'}
              </h1>
            </div>
          </div>

          <div className="rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-500/20 p-4 text-xs text-red-800 dark:text-red-200 leading-relaxed space-y-1.5">
            <p className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="size-3.5 shrink-0" />
              <span>Google Drive &amp; Anti-Resell Protection</span>
            </p>
            <p>
              {authState.error ||
                errorMsg ||
                'Only Google accounts explicitly shared on plain.txt by the admin may access this studio, limited to one registered device.'}
            </p>
          </div>

          <div className="rounded-2xl bg-gray-100 dark:bg-white/5 border border-gray-200 dark:border-white/10 p-3.5 text-[11px] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-gray-500 dark:text-gray-400">System ID</span>
              <span className="font-mono font-bold">{authState.deviceCode || 'UNKNOWN'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-gray-500 dark:text-gray-400">Admin Contact</span>
              <span className="font-semibold text-brand-600 dark:text-brand-400">{ADMIN_CONTACT_EMAIL}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="w-full py-2.5 px-4 rounded-xl border border-gray-300 dark:border-white/15 bg-gray-50 dark:bg-white/5 hover:bg-gray-100 dark:hover:bg-white/10 text-xs font-bold flex items-center justify-center gap-2 transition-colors"
          >
            <LogOut className="size-3.5" />
            <span>Sign in with a Different Google Account</span>
          </button>
        </div>
      </div>
    );
  }

  // Unauthenticated: Google Sign-In Gate
  return (
    <div className="min-h-screen w-full bg-gray-50 dark:bg-[#0d0e13] text-gray-900 dark:text-white flex items-center justify-center p-5">
      <div className="w-full max-w-md rounded-3xl border border-gray-200 dark:border-white/10 bg-white dark:bg-[#151720] p-7 shadow-2xl space-y-5">
        <div className="flex items-center gap-3.5">
          <div className="size-12 rounded-2xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center shrink-0">
            <Lock className="size-6 text-brand-600 dark:text-brand-400" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold tracking-tight">GarmentsAddiction</h1>
            <p className="text-xs text-gray-500 dark:text-gray-400">3D Apparel Studio · Protected Online Access</p>
          </div>
        </div>

        <div className="rounded-2xl bg-indigo-50 dark:bg-brand-500/10 border border-indigo-200 dark:border-brand-500/25 p-3.5 text-xs space-y-1.5">
          <div className="flex items-center gap-1.5 font-bold text-indigo-700 dark:text-brand-300">
            <Laptop className="size-3.5 shrink-0" />
            <span>Google Drive Access Verification</span>
          </div>
          <p className="text-[11px] text-gray-700 dark:text-gray-300 leading-relaxed">
            Sign in with the exact Google account that was granted access to <code className="font-mono font-bold">plain.txt</code> on Google Drive. Sharing or reselling access across other accounts or devices is blocked.
          </p>
          {authState.deviceCode && (
            <div className="pt-1 flex items-center justify-between text-[10px] text-gray-500 dark:text-gray-400 font-mono">
              <span>System ID:</span>
              <span className="font-bold text-gray-900 dark:text-white">{authState.deviceCode}</span>
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="rounded-xl border bg-red-50 dark:bg-red-500/15 border-red-200 dark:border-red-500/35 text-red-700 dark:text-red-300 p-3 text-xs font-semibold flex items-start gap-2">
            <ShieldAlert className="size-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {!GOOGLE_CLIENT_ID ? (
          <div className="rounded-2xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 p-4 text-xs text-amber-900 dark:text-amber-200 space-y-2">
            <p className="font-extrabold">Admin Setup Required</p>
            <p className="text-[11px] leading-relaxed">
              Add <code className="font-mono font-bold">VITE_GOOGLE_CLIENT_ID</code> and{' '}
              <code className="font-mono font-bold">VITE_GOOGLE_AUTH_BACKEND_URL</code> (connected to your Google Drive{' '}
              <code className="font-mono font-bold">plain.txt</code>) in <code className="font-mono">.env.local</code> or GitHub Repository Variables to enable Google Sign-In.
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center py-2 space-y-3">
            {isSigningIn ? (
              <div className="flex items-center gap-2 text-xs font-bold text-brand-600 dark:text-brand-400 py-2">
                <Loader2 className="size-4 animate-spin" />
                <span>Verifying Google Drive access...</span>
              </div>
            ) : (
              <div ref={googleBtnRef} id="ga-google-signin-btn" className="min-h-[44px] flex items-center justify-center" />
            )}
          </div>
        )}

        <div className="pt-2 flex items-center justify-between text-[10px] text-gray-500 dark:text-gray-400 border-t border-gray-200 dark:border-white/10">
          <span className="inline-flex items-center gap-1">
            <ShieldCheck className="size-3.5 text-emerald-500" />
            <span>Anti-Resell Google Auth</span>
          </span>
          <span>Need access? {ADMIN_CONTACT_EMAIL}</span>
        </div>
      </div>
    </div>
  );
}
