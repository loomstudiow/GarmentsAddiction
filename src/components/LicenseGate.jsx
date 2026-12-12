import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  KeyRound,
  Mail,
  Laptop,
  WifiOff,
  Loader2,
  Lock,
  CheckCircle2,
  AlertTriangle
} from 'lucide-react';
import { checkLicenseStatus, activateLicenseOnline, clearStoredCertificate } from '../utils/licenseManager';
import { ADMIN_CONTACT_LABEL } from '../utils/licenseConfig';

export function LicenseGate({ children }) {
  const [licenseState, setLicenseState] = useState({ status: 'checking' });
  const [email, setEmail] = useState('');
  const [licenseKey, setLicenseKey] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isResellError, setIsResellError] = useState(false);

  const runLocalVerification = async () => {
    try {
      const result = await checkLicenseStatus();
      setLicenseState(result);
    } catch (err) {
      setLicenseState({
        status: 'blocked',
        message: 'Resell not allowed, contact admin.',
        detail: 'System integrity verification failed.'
      });
    }
  };

  useEffect(() => {
    runLocalVerification();
  }, []);

  const handleActivate = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setIsResellError(false);
    setIsSubmitting(true);

    try {
      const verified = await activateLicenseOnline({ licenseKey, email });
      setLicenseState(verified);
    } catch (err) {
      const msg = err?.message || 'Activation failed. Contact admin.';
      setErrorMsg(msg);
      if (err?.code === 'RESELL_BLOCKED' || msg.toLowerCase().includes('resell')) {
        setIsResellError(true);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  if (licenseState.status === 'checking') {
    return (
      <div className="min-h-screen w-full bg-[#0d0e13] text-white flex flex-col items-center justify-center p-6">
        <div className="w-12 h-12 rounded-2xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center mb-4">
          <Loader2 className="size-6 text-brand-400 animate-spin" />
        </div>
        <p className="text-sm font-bold tracking-wide">Verifying Device License...</p>
        <p className="text-xs text-gray-400 mt-1">Checking system fingerprint offline</p>
      </div>
    );
  }

  if (licenseState.status === 'valid') {
    return children;
  }

  if (licenseState.status === 'blocked') {
    return (
      <div className="min-h-screen w-full bg-[#0d0e13] text-white flex items-center justify-center p-5">
        <div className="w-full max-w-md rounded-3xl border border-red-500/35 bg-[#151720] p-7 shadow-2xl space-y-5">
          <div className="flex items-center gap-3">
            <div className="size-12 rounded-2xl bg-red-500/15 border border-red-500/30 flex items-center justify-center shrink-0">
              <ShieldAlert className="size-6 text-red-400" />
            </div>
            <div>
              <span className="inline-block text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded bg-red-500/20 text-red-300 mb-1">
                Access Denied
              </span>
              <h1 className="text-lg font-extrabold text-white leading-tight">
                {licenseState.message || 'Resell not allowed, contact admin.'}
              </h1>
            </div>
          </div>

          <div className="rounded-2xl bg-red-950/30 border border-red-500/20 p-4 text-xs text-red-200 leading-relaxed space-y-1.5">
            <p className="font-semibold flex items-center gap-1.5 text-red-300">
              <AlertTriangle className="size-3.5 shrink-0" />
              <span>Different System / Unauthorized Copy Detected</span>
            </p>
            <p className="text-gray-300">
              {licenseState.detail ||
                'This GarmentsAddiction copy is locked to a different system. Reselling or transferring activated files to another computer or mobile device is not permitted.'}
            </p>
          </div>

          <div className="rounded-2xl bg-white/5 border border-white/10 p-3.5 text-[11px] text-gray-300 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-gray-400">Current System ID</span>
              <span className="font-mono font-bold text-white">{licenseState.deviceCode || 'UNKNOWN'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-gray-400">Admin Contact</span>
              <span className="font-semibold text-brand-400">{ADMIN_CONTACT_LABEL}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={async () => {
              await clearStoredCertificate();
              setErrorMsg('');
              setIsResellError(false);
              await runLocalVerification();
            }}
            className="w-full py-2.5 px-4 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-bold text-gray-200 transition-colors"
          >
            Activate with a Different License Key
          </button>
        </div>
      </div>
    );
  }

  // Unactivated: First-Time Login & System Binding Screen
  const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;

  return (
    <div className="min-h-screen w-full bg-[#0d0e13] text-white flex items-center justify-center p-5">
      <div className="w-full max-w-md rounded-3xl border border-white/10 bg-[#151720] p-7 shadow-2xl space-y-5">
        <div className="flex items-center gap-3.5">
          <div className="size-12 rounded-2xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center shrink-0">
            <Lock className="size-6 text-brand-400" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-white">GarmentsAddiction</h1>
            <p className="text-xs text-gray-400">First-Time System Activation (Offline-Ready)</p>
          </div>
        </div>

        <div className="rounded-2xl bg-brand-500/10 border border-brand-500/25 p-3.5 text-xs text-gray-200 space-y-1">
          <div className="flex items-center gap-1.5 font-bold text-brand-300">
            <Laptop className="size-3.5 shrink-0" />
            <span>Single-System Offline Lock</span>
          </div>
          <p className="text-[11px] text-gray-300 leading-relaxed">
            Sign in once with your buyer email and license key to bind this app to your device. After activation, you can use GarmentsAddiction <strong>100% offline</strong> on this machine.
          </p>
          <div className="pt-1 flex items-center justify-between text-[10px] text-gray-400 font-mono">
            <span>Device ID:</span>
            <span className="text-white font-bold">{licenseState.deviceCode}</span>
          </div>
        </div>

        {isOffline && (
          <div className="rounded-xl bg-amber-500/15 border border-amber-500/30 p-3 text-xs text-amber-300 flex items-center gap-2">
            <WifiOff className="size-4 shrink-0" />
            <span>Connect to the internet once to activate your license key.</span>
          </div>
        )}

        {errorMsg && (
          <div
            className={`rounded-xl border p-3 text-xs font-semibold flex items-start gap-2 ${
              isResellError
                ? 'bg-red-500/15 border-red-500/35 text-red-300'
                : 'bg-amber-500/15 border-amber-500/30 text-amber-200'
            }`}
          >
            <ShieldAlert className="size-4 shrink-0 mt-0.5" />
            <div>
              <p>{errorMsg}</p>
              {isResellError && (
                <p className="text-[10px] text-red-200/80 mt-1">Admin: {ADMIN_CONTACT_LABEL}</p>
              )}
            </div>
          </div>
        )}

        <form onSubmit={handleActivate} className="space-y-3.5">
          <div>
            <label className="block text-[11px] font-bold text-gray-300 mb-1.5">Buyer Email</label>
            <div className="relative">
              <Mail className="size-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@brand.com"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-black/30 border border-white/15 focus:border-brand-500 outline-none text-sm text-white placeholder:text-gray-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-gray-300 mb-1.5">License Key</label>
            <div className="relative">
              <KeyRound className="size-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                value={licenseKey}
                onChange={(e) => setLicenseKey(e.target.value)}
                placeholder="GA-XXXX-XXXX-XXXX"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-black/30 border border-white/15 focus:border-brand-500 outline-none text-sm font-mono uppercase text-white placeholder:text-gray-500"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-3 px-4 rounded-xl bg-brand-600 hover:bg-brand-500 text-white font-extrabold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60 shadow-lg shadow-brand-500/20"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                <span>Activating System...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="size-4" />
                <span>Activate &amp; Lock to This System</span>
              </>
            )}
          </button>
        </form>

        <div className="pt-1 flex items-center justify-between text-[10px] text-gray-400 border-t border-white/10">
          <span className="inline-flex items-center gap-1">
            <CheckCircle2 className="size-3 text-emerald-400" />
            <span>Works offline after activation</span>
          </span>
          <span>Need help? {ADMIN_CONTACT_LABEL}</span>
        </div>
      </div>
    </div>
  );
}
