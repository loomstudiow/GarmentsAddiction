import fs from 'fs';
import path from 'path';
import http from 'http';
import crypto from 'crypto';

const rootDir = process.cwd();
const secretsDir = path.join(rootDir, 'license-server', '.secrets');
const privPath = path.join(secretsDir, 'private-jwk.json');
const licensesPath = path.join(secretsDir, 'licenses.json');

function ensureSecretsExist() {
  if (!fs.existsSync(privPath)) {
    throw new Error(`Private signing key not found at ${privPath}`);
  }
  if (!fs.existsSync(licensesPath)) {
    fs.writeFileSync(licensesPath, JSON.stringify({}, null, 2));
  }
}

function loadLicenses() {
  ensureSecretsExist();
  return JSON.parse(fs.readFileSync(licensesPath, 'utf8') || '{}');
}

function saveLicenses(map) {
  fs.writeFileSync(licensesPath, JSON.stringify(map, null, 2));
}

function toBase64Url(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function signCertificate(payloadObj) {
  const jwk = JSON.parse(fs.readFileSync(privPath, 'utf8'));
  const privateKey = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
  const payloadJson = JSON.stringify(payloadObj);
  const sig = crypto.sign('sha256', Buffer.from(payloadJson, 'utf8'), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363'
  });
  return {
    payloadJson,
    signature: toBase64Url(sig)
  };
}

function generateKeyCode() {
  const hex = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `GA-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

const [, , cmd = 'help', arg1 = '', arg2 = ''] = process.argv;

if (cmd === 'issue') {
  const map = loadLicenses();
  const key = (arg2 || generateKeyCode()).trim().toUpperCase();
  const email = arg1.trim().toLowerCase();
  map[key] = {
    key,
    email,
    boundSystemHash: null,
    createdAt: new Date().toISOString(),
    activatedAt: null,
    revoked: false
  };
  saveLicenses(map);
  console.log(`Issued License Key: ${key}${email ? ` (Email lock: ${email})` : ' (Binds email on first login)'}`);
} else if (cmd === 'list') {
  const map = loadLicenses();
  console.table(
    Object.values(map).map((r) => ({
      key: r.key,
      email: r.email || '(unclaimed)',
      device: r.boundDeviceCode || '(unactivated)',
      revoked: Boolean(r.revoked),
      activatedAt: r.activatedAt || '-'
    }))
  );
} else if (cmd === 'reset') {
  const key = arg1.trim().toUpperCase();
  const map = loadLicenses();
  if (!map[key]) {
    console.error(`Key not found: ${key}`);
    process.exit(1);
  }
  map[key].boundSystemHash = null;
  map[key].boundDeviceCode = null;
  map[key].boundDeviceLabel = null;
  map[key].activatedAt = null;
  saveLicenses(map);
  console.log(`Device lock reset for key: ${key}`);
} else if (cmd === 'revoke') {
  const key = arg1.trim().toUpperCase();
  const map = loadLicenses();
  if (!map[key]) {
    console.error(`Key not found: ${key}`);
    process.exit(1);
  }
  map[key].revoked = true;
  saveLicenses(map);
  console.log(`Revoked key: ${key}`);
} else if (cmd === 'serve') {
  ensureSecretsExist();
  const port = Number(arg1) || 8787;
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  };

  const server = http.createServer((req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      return res.end();
    }

    const urlPath = (req.url || '/').split('?')[0].replace(/\/+$/, '') || '/';
    if (req.method === 'GET' && urlPath === '/') {
      res.writeHead(200, { 'Content-Type': 'application/json', ...corsHeaders });
      return res.end(JSON.stringify({ ok: true, service: 'Local GarmentsAddiction License Server' }));
    }

    if (req.method === 'POST' && urlPath === '/activate') {
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
      });
      req.on('end', () => {
        const reply = (status, body) => {
          res.writeHead(status, { 'Content-Type': 'application/json', ...corsHeaders });
          res.end(JSON.stringify(body));
        };

        let body;
        try {
          body = JSON.parse(raw || '{}');
        } catch (e) {
          return reply(400, { error: 'Invalid request JSON.' });
        }

        const licenseKey = String(body?.licenseKey || '').trim().toUpperCase();
        const email = String(body?.email || '').trim().toLowerCase();
        const systemHash = String(body?.systemHash || '').trim();
        const deviceCode = String(body?.deviceCode || '').trim();
        const deviceLabel = String(body?.deviceLabel || '').trim();

        if (!licenseKey || !email || !systemHash) {
          return reply(400, { error: 'License key, email, and system ID are required.' });
        }

        const map = loadLicenses();
        const record = map[licenseKey];
        if (!record || record.revoked) {
          return reply(403, { error: 'Invalid or revoked license key. Contact admin.', code: 'INVALID_KEY' });
        }

        if (record.email && record.email.toLowerCase() !== email) {
          return reply(403, { error: 'Resell not allowed, contact admin.', code: 'RESELL_BLOCKED' });
        }

        if (record.boundSystemHash && record.boundSystemHash !== systemHash) {
          return reply(403, { error: 'Resell not allowed, contact admin.', code: 'RESELL_BLOCKED' });
        }

        const now = new Date().toISOString();
        if (!record.boundSystemHash) {
          record.email = record.email || email;
          record.boundSystemHash = systemHash;
          record.boundDeviceCode = deviceCode;
          record.boundDeviceLabel = deviceLabel;
          record.activatedAt = now;
          saveLicenses(map);
        }

        const certificate = signCertificate({
          licenseKey,
          email: record.email,
          systemHash,
          deviceCode,
          issuedAt: record.activatedAt || now,
          expiresAt: record.expiresAt || null
        });

        return reply(200, { ok: true, certificate });
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json', ...corsHeaders });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  server.listen(port, () => {
    console.log(`[License Server] Listening on http://localhost:${port}`);
  });
} else {
  console.log('Usage: node scripts/license-admin.mjs <issue|list|reset|revoke|serve> [args]');
}
