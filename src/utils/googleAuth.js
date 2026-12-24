import {
  GOOGLE_CLIENT_ID,
  GOOGLE_AUTH_BACKEND_URL,
  AUTHORIZED_EMAIL_HASHES
} from '../config/authConfig';

const SESSION_KEY = 'ga_google_auth_session_v1';
const LOCAL_LOCK_KEY = 'ga_google_device_lock_v1';
const DEVICE_SIG_CACHE_KEY = 'ga_device_sig_v1';
let memoryDeviceSig = null;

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

function getWebGLSignature() {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl) return { vendor: 'no-webgl', renderer: 'no-webgl' };
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const vendor = debugInfo
      ? String(gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) || '')
      : String(gl.getParameter(gl.VENDOR) || '');
    const renderer = debugInfo
      ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) || '')
      : String(gl.getParameter(gl.RENDERER) || '');
    return { vendor, renderer };
  } catch (e) {
    return { vendor: 'err', renderer: 'err' };
  }
}

function getCanvasRasterSignature() {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 48;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 'no-2d';
    ctx.textBaseline = 'top';
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#14151a';
    ctx.fillRect(0, 0, 240, 48);
    ctx.fillStyle = '#4258d8';
    ctx.fillText('GarmentsAddiction-OnlineAuth-v1', 8, 12);
    ctx.strokeStyle = '#10b981';
    ctx.beginPath();
    ctx.arc(200, 24, 14, 0, Math.PI * 2);
    ctx.stroke();
    return canvas.toDataURL();
  } catch (e) {
    return 'no-canvas';
  }
}

/**
 * Computes a stable hardware/browser fingerprint to detect credential sharing across devices.
 */
export async function computeDeviceSignature() {
  if (memoryDeviceSig) return memoryDeviceSig;
  try {
    const cached = sessionStorage.getItem(DEVICE_SIG_CACHE_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (parsed?.systemHash && parsed?.deviceCode) {
        memoryDeviceSig = parsed;
        return parsed;
      }
    }
  } catch (e) {}

  const gl = getWebGLSignature();
  const screenW = typeof screen !== 'undefined' ? screen.width : 0;
  const screenH = typeof screen !== 'undefined' ? screen.height : 0;
  const dims = [screenW, screenH].sort((a, b) => a - b);

  const traits = {
    platform: typeof navigator !== 'undefined' ? (navigator.platform || '') : '',
    cores: typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency || 0) : 0,
    memory: typeof navigator !== 'undefined' ? (navigator.deviceMemory || 0) : 0,
    touch: typeof navigator !== 'undefined' ? (navigator.maxTouchPoints || 0) : 0,
    screenMin: dims[0],
    screenMax: dims[1],
    colorDepth: typeof screen !== 'undefined' ? (screen.colorDepth || 0) : 0,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
    lang: typeof navigator !== 'undefined' ? (navigator.language || '') : '',
    glVendor: gl.vendor,
    glRenderer: gl.renderer,
    canvasSig: getCanvasRasterSignature()
  };

  const systemHash = await sha256Hex(JSON.stringify(traits));
  const shortHex = systemHash.slice(0, 12).toUpperCase();
  const deviceCode = `SYS-${shortHex.slice(0, 4)}-${shortHex.slice(4, 8)}-${shortHex.slice(8, 12)}`;
  const deviceLabel = `${traits.platform || 'Web'} · ${(gl.renderer || 'WebGL').slice(0, 48)}`;

  const deviceSig = { systemHash, deviceCode, deviceLabel };
  memoryDeviceSig = deviceSig;
  try {
    sessionStorage.setItem(DEVICE_SIG_CACHE_KEY, JSON.stringify(deviceSig));
  } catch (e) {}
  return deviceSig;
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
 * Verifies Google Sign-In token online, enforces Google Drive plain.txt / allowlist access,
 * and locks the session to the current device to prevent reselling.
 */
export async function authenticateWithGoogleCredential(idToken) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Internet connection required to sign in.');
  }

  const sys = await computeDeviceSignature();
  const backendUrl = String(GOOGLE_AUTH_BACKEND_URL || '').trim();

  // When Apps Script backend is configured, decode JWT locally for UI metadata and let Apps Script
  // perform the single authoritative oauth2.googleapis.com/tokeninfo + Drive check (saves 1 network round-trip!)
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

  // 1. Live Google Drive (plain.txt) & 1-device check via Apps Script backend
  if (backendUrl) {
    let resp;
    try {
      resp = await fetch(backendUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'verify',
          idToken,
          systemHash: sys.systemHash,
          deviceCode: sys.deviceCode,
          deviceLabel: sys.deviceLabel
        })
      });
    } catch (netErr) {
      throw new Error('Could not reach the Google Drive access verification service. Check your connection.');
    }

    const payload = await resp.json().catch(() => ({}));
    if (!resp.ok || !payload?.allowed) {
      const err = new Error(
        payload?.error || 'Resell not allowed. Request access to plain.txt from admin.'
      );
      err.code = payload?.code || 'RESELL_BLOCKED';
      throw err;
    }

    const session = {
      idToken,
      user: {
        ...googleUser,
        role: payload.role || 'viewer'
      },
      systemHash: sys.systemHash,
      deviceCode: sys.deviceCode,
      verifiedAt: Date.now()
    };
    saveAuthSession(session);
    return session;
  }

  // 2. Fallback: Check baked-in SHA-256 Authorized Email Hash Allowlist + local account lock
  const emailHash = await sha256Hex(googleUser.email);
  if (!Array.isArray(AUTHORIZED_EMAIL_HASHES) || AUTHORIZED_EMAIL_HASHES.length === 0) {
    const err = new Error(
      'Access verification backend is not configured yet. Connect Google Apps Script for plain.txt or add approved emails.'
    );
    err.code = 'AUTH_NOT_CONFIGURED';
    throw err;
  }

  if (!AUTHORIZED_EMAIL_HASHES.includes(emailHash)) {
    const err = new Error(
      'Access denied. Only users granted access to plain.txt can use this app — resell not allowed, contact admin.'
    );
    err.code = 'ACCESS_DENIED';
    throw err;
  }

  // Enforce local 1-account lock per browser device
  try {
    const existingLockRaw = localStorage.getItem(LOCAL_LOCK_KEY);
    if (existingLockRaw) {
      const existingLock = JSON.parse(existingLockRaw);
      if (existingLock.emailHash && existingLock.emailHash !== emailHash) {
        const err = new Error('Resell not allowed, contact admin. This device is locked to another Google account.');
        err.code = 'RESELL_BLOCKED';
        throw err;
      }
    } else {
      localStorage.setItem(
        LOCAL_LOCK_KEY,
        JSON.stringify({ emailHash, systemHash: sys.systemHash, lockedAt: Date.now() })
      );
    }
  } catch (e) {
    if (e?.code === 'RESELL_BLOCKED') throw e;
  }

  const session = {
    idToken,
    user: googleUser,
    systemHash: sys.systemHash,
    deviceCode: sys.deviceCode,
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
  try {
    const cachedSigRaw = sessionStorage.getItem(DEVICE_SIG_CACHE_KEY);
    if (cachedSigRaw) {
      const cachedSig = JSON.parse(cachedSigRaw);
      if (cachedSig?.systemHash && saved.systemHash && cachedSig.systemHash !== saved.systemHash) {
        return null;
      }
    }
  } catch (e) {}
  return saved;
}

/**
 * Re-validates the active online session on startup so revoked Drive access takes effect immediately.
 */
export async function restoreAndVerifyOnlineSession() {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { status: 'offline' };
  }

  const sys = await computeDeviceSignature();
  const saved = readAuthSession();
  if (!saved || !saved.idToken) {
    return { status: 'unauthenticated', ...sys };
  }

  try {
    const verifiedSession = await authenticateWithGoogleCredential(saved.idToken);
    return { status: 'authenticated', session: verifiedSession, ...sys };
  } catch (err) {
    clearAuthSession();
    return {
      status: err?.code === 'RESELL_BLOCKED' || err?.code === 'ACCESS_DENIED' ? 'blocked' : 'unauthenticated',
      error: err?.message,
      code: err?.code,
      ...sys
    };
  }
}
