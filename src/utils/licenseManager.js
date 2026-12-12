import { LICENSE_PUBLIC_JWK, LICENSE_API_URL } from './licenseConfig';

const STORAGE_KEY = 'ga_offline_license_v1';
const IDB_NAME = 'GarmentsAddictionLicenseDB';
const IDB_STORE = 'certificates';
const IDB_RECORD_KEY = 'active_cert';

function bytesToHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function base64UrlToUint8Array(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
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
    ctx.fillStyle = '#f97316';
    ctx.fillText('GarmentsAddiction-SysLock-v1', 8, 12);
    ctx.strokeStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(200, 24, 14, 0, Math.PI * 2);
    ctx.stroke();
    return canvas.toDataURL();
  } catch (e) {
    return 'no-canvas';
  }
}

/**
 * Computes a deterministic hardware/system fingerprint hash that remains stable across
 * browser reloads and offline sessions, while differing across distinct machines/devices.
 */
export async function computeSystemFingerprint() {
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

  const encoded = new TextEncoder().encode(JSON.stringify(traits));
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const systemHash = bytesToHex(digest);
  const shortHex = systemHash.slice(0, 12).toUpperCase();
  const deviceCode = `SYS-${shortHex.slice(0, 4)}-${shortHex.slice(4, 8)}-${shortHex.slice(8, 12)}`;
  const deviceLabel = `${traits.platform || 'Unknown'} · ${(gl.renderer || 'WebGL').slice(0, 48)}`;

  return { systemHash, deviceCode, deviceLabel };
}

function openLicenseDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readStoredCertificate() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch (e) {}

  if (!raw) {
    try {
      const db = await openLicenseDb();
      raw = await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const store = tx.objectStore(IDB_STORE);
        const getReq = store.get(IDB_RECORD_KEY);
        getReq.onsuccess = () => resolve(getReq.result || null);
        getReq.onerror = () => resolve(null);
      });
      if (raw) {
        try {
          localStorage.setItem(STORAGE_KEY, typeof raw === 'string' ? raw : JSON.stringify(raw));
        } catch (e) {}
      }
    } catch (e) {}
  }

  if (!raw) return null;
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch (e) {
    return null;
  }
}

export async function saveStoredCertificate(cert) {
  const serialized = JSON.stringify(cert);
  try {
    localStorage.setItem(STORAGE_KEY, serialized);
  } catch (e) {}
  try {
    const db = await openLicenseDb();
    await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(serialized, IDB_RECORD_KEY);
      tx.oncomplete = resolve;
      tx.onerror = resolve;
    });
  } catch (e) {}
}

export async function clearStoredCertificate() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (e) {}
  try {
    const db = await openLicenseDb();
    await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(IDB_RECORD_KEY);
      tx.oncomplete = resolve;
      tx.onerror = resolve;
    });
  } catch (e) {}
}

let cachedVerifyKey = null;

async function getVerifyKey() {
  if (cachedVerifyKey) return cachedVerifyKey;
  cachedVerifyKey = await crypto.subtle.importKey(
    'jwk',
    LICENSE_PUBLIC_JWK,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify']
  );
  return cachedVerifyKey;
}

export async function verifyCertificateSignature(cert) {
  if (!cert || typeof cert.payloadJson !== 'string' || typeof cert.signature !== 'string') {
    return false;
  }
  try {
    const verifyKey = await getVerifyKey();
    const payloadBytes = new TextEncoder().encode(cert.payloadJson);
    const sigBytes = base64UrlToUint8Array(cert.signature);
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      verifyKey,
      sigBytes,
      payloadBytes
    );
  } catch (e) {
    return false;
  }
}

/**
 * Verifies the device license locally (100% offline).
 * Returns status: 'valid' | 'unactivated' | 'blocked'
 */
export async function checkLicenseStatus() {
  const sys = await computeSystemFingerprint();
  const cert = await readStoredCertificate();

  if (!cert) {
    return {
      status: 'unactivated',
      ...sys
    };
  }

  const isSigValid = await verifyCertificateSignature(cert);
  if (!isSigValid) {
    return {
      status: 'blocked',
      reason: 'INVALID_SIGNATURE',
      message: 'Resell not allowed, contact admin.',
      detail: 'License signature check failed on this system.',
      ...sys
    };
  }

  let payload = null;
  try {
    payload = JSON.parse(cert.payloadJson);
  } catch (e) {
    return {
      status: 'blocked',
      reason: 'CORRUPT_CERT',
      message: 'Resell not allowed, contact admin.',
      detail: 'Corrupt offline license data.',
      ...sys
    };
  }

  if (!payload || payload.systemHash !== sys.systemHash) {
    return {
      status: 'blocked',
      reason: 'DEVICE_MISMATCH',
      message: 'Resell not allowed, contact admin.',
      detail: 'This application is locked to a different device/system.',
      licensedEmail: payload?.email || '',
      licensedKey: payload?.licenseKey || '',
      ...sys
    };
  }

  if (payload.expiresAt && Date.now() > Date.parse(payload.expiresAt)) {
    return {
      status: 'blocked',
      reason: 'EXPIRED',
      message: 'License expired, contact admin.',
      detail: 'Your offline activation period has expired.',
      ...sys
    };
  }

  return {
    status: 'valid',
    payload,
    ...sys
  };
}

/**
 * First-time online activation: binds the License Key permanently to the current device's
 * systemHash on the server and caches the ECDSA-signed offline certificate locally.
 */
export async function activateLicenseOnline({ licenseKey, email, apiUrl = LICENSE_API_URL }) {
  const cleanKey = String(licenseKey || '').trim().toUpperCase();
  const cleanEmail = String(email || '').trim().toLowerCase();

  if (!cleanKey) {
    throw new Error('Please enter your license key.');
  }
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Please enter a valid email address.');
  }

  const sys = await computeSystemFingerprint();
  const baseUrl = String(apiUrl || LICENSE_API_URL).replace(/\/+$/, '');

  let response;
  try {
    response = await fetch(`${baseUrl}/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        licenseKey: cleanKey,
        email: cleanEmail,
        systemHash: sys.systemHash,
        deviceCode: sys.deviceCode,
        deviceLabel: sys.deviceLabel
      })
    });
  } catch (networkErr) {
    throw new Error(
      'Unable to reach activation server. Connect to the internet for first-time activation.'
    );
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data?.certificate) {
    const err = new Error(data?.error || 'Activation failed. Contact admin.');
    err.code = data?.code || (response.status === 403 ? 'RESELL_BLOCKED' : 'ACTIVATION_FAILED');
    throw err;
  }

  const verified = await verifyCertificateSignature(data.certificate);
  if (!verified) {
    throw new Error('Resell not allowed, contact admin.');
  }

  const parsedPayload = JSON.parse(data.certificate.payloadJson);
  if (parsedPayload.systemHash !== sys.systemHash) {
    throw new Error('Resell not allowed, contact admin.');
  }

  await saveStoredCertificate(data.certificate);
  return {
    status: 'valid',
    payload: parsedPayload,
    ...sys
  };
}
