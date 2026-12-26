import {
  GOOGLE_CLIENT_ID,
  GOOGLE_AUTH_BACKEND_URL,
  AUTHORIZED_EMAIL_HASHES
} from '../config/authConfig';

const SESSION_KEY = 'ga_google_auth_session_v1';

function bytesToHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function sha256Hex(input) {
  const encoded = new TextEncoder().encode(String(input || ''));
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return bytesToHex(digest);
}

let gsiScriptPromise = null;

export function loadGoogleIdentityScript() {
  if (typeof window === 'undefined') return Promise.reject(new Error('No browser window'));
  if (window.google?.accounts?.id) return Promise.resolve(window.google);
  if (gsiScriptPromise) return gsiScriptPromise;

  gsiScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src*="accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.google));
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In script')));
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.google?.accounts?.id) {
        resolve(window.google);
      } else {
        gsiScriptPromise = null;
        reject(new Error('Google Identity Services unavailable'));
      }
    };
    script.onerror = () => {
      gsiScriptPromise = null;
      reject(new Error('Unable to load Google Sign-In. Check your internet connection.'));
    };
    document.head.appendChild(script);
  });

  return gsiScriptPromise;
}

function parseJwtPayload(idToken) {
  try {
    const parts = String(idToken || '').split('.');
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '==='.slice((b64.length + 3) % 4);
    const json = decodeURIComponent(
      Array.from(atob(padded))
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(json);
  } catch (e) {
    return null;
  }
}

export async function verifyGoogleIdTokenOnline(idToken) {
  if (!idToken) throw new Error('Missing Google credential token.');

  const res = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`
  );
  if (!res.ok) {
    throw new Error('Google sign-in token could not be verified.');
  }

  const info = await res.json();
  const isVerified = info.email_verified === true || info.email_verified === 'true';
  if (!isVerified || !info.email) {
    throw new Error('Your Google account email must be verified.');
  }
  if (GOOGLE_CLIENT_ID && info.aud && info.aud !== GOOGLE_CLIENT_ID) {
    throw new Error('Google token audience mismatch.');
  }
  if (info.exp && Number(info.exp) * 1000 <= Date.now()) {
    throw new Error('Google session expired. Please sign in again.');
  }

  return {
    email: String(info.email).trim().toLowerCase(),
    name: String(info.name || info.email),
    picture: String(info.picture || ''),
    sub: String(info.sub || ''),
    exp: Number(info.exp || 0) * 1000
  };
}

function saveAuthSession(session) {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch (e) {}
}

export function clearAuthSession() {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch (e) {}
  try {
    if (typeof window !== 'undefined') {
      window.google?.accounts?.id?.disableAutoSelect();
    }
  } catch (e) {}
}

function readAuthSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

/**
 * Verifies Google Sign-In token online and enforces Google Drive / allowlist email access
 * across any device.
 */
export async function authenticateWithGoogleCredential(idToken) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Internet connection required to sign in.');
  }

  const backendUrl = String(GOOGLE_AUTH_BACKEND_URL || '').trim();

  // When Apps Script backend is configured, decode JWT locally for UI metadata and let Apps Script
  // perform the single authoritative oauth2.googleapis.com/tokeninfo + Drive email check.
  let googleUser = null;
  if (backendUrl) {
    const claims = parseJwtPayload(idToken);
    if (claims?.exp && Number(claims.exp) * 1000 <= Date.now()) {
      throw new Error('Google session expired. Please sign in again.');
    }
    googleUser = claims?.email
      ? {
          email: String(claims.email).trim().toLowerCase(),
          name: String(claims.name || claims.email),
          picture: String(claims.picture || ''),
          sub: String(claims.sub || ''),
          exp: Number(claims.exp || 0) * 1000
        }
      : null;
  }

  if (!googleUser) {
    googleUser = await verifyGoogleIdTokenOnline(idToken);
  }

  // 1. Live Google Drive email check via Apps Script backend
  if (backendUrl) {
    let resp;
    try {
      resp = await fetch(backendUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'verify',
          idToken
        })
      });
    } catch (netErr) {
      throw new Error('Could not reach the Google Drive access verification service. Check your connection.');
    }

    const payload = await resp.json().catch(() => ({}));
    if (!resp.ok || !payload?.allowed) {
      const err = new Error(
        payload?.error || 'Access denied. Your Google email is not authorized on the shared Google Doc.'
      );
      err.code = payload?.code || 'ACCESS_DENIED';
      throw err;
    }

    const session = {
      idToken,
      user: {
        ...googleUser,
        role: payload.role || 'viewer'
      },
      verifiedAt: Date.now()
    };
    saveAuthSession(session);
    return session;
  }

  // 2. Fallback: Check baked-in SHA-256 Authorized Email Hash Allowlist
  const emailHash = await sha256Hex(googleUser.email);
  if (!Array.isArray(AUTHORIZED_EMAIL_HASHES) || AUTHORIZED_EMAIL_HASHES.length === 0) {
    const err = new Error(
      'Access verification backend is not configured yet. Connect Google Apps Script for your Google Doc or add approved emails.'
    );
    err.code = 'AUTH_NOT_CONFIGURED';
    throw err;
  }

  if (!AUTHORIZED_EMAIL_HASHES.includes(emailHash)) {
    const err = new Error(
      'Access denied. Only Google email addresses granted access to the shared Google Doc can use this app.'
    );
    err.code = 'ACCESS_DENIED';
    throw err;
  }

  const session = {
    idToken,
    user: googleUser,
    verifiedAt: Date.now()
  };
  saveAuthSession(session);
  return session;
}

/**
 * Synchronously checks sessionStorage for an unexpired session belonging to this browser.
 * Lets returning users bypass the network spinner immediately while Apps Script verifies in the background.
 */
export function getFastCachedSession() {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return null;
  }
  const saved = readAuthSession();
  if (!saved || !saved.idToken || !saved.user) {
    return null;
  }
  const claims = parseJwtPayload(saved.idToken);
  if (claims?.exp && Number(claims.exp) * 1000 <= Date.now()) {
    return null;
  }
  return saved;
}

/**
 * Re-validates the active online session on startup so revoked Drive access takes effect immediately.
 */
export async function restoreAndVerifyOnlineSession() {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { status: 'offline' };
  }

  const saved = readAuthSession();
  if (!saved || !saved.idToken) {
    return { status: 'unauthenticated' };
  }

  try {
    const verifiedSession = await authenticateWithGoogleCredential(saved.idToken);
    return { status: 'authenticated', session: verifiedSession };
  } catch (err) {
    clearAuthSession();
    return {
      status: err?.code === 'ACCESS_DENIED' ? 'blocked' : 'unauthenticated',
      error: err?.message,
      code: err?.code
    };
  }
}
