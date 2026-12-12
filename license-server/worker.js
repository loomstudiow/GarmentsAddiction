/**
 * GarmentsAddiction Zero-Cost Cloudflare Worker License Activation Server
 *
 * Free-tier compatible (Cloudflare Workers + KV):
 * - First-time activation binds 1 License Key -> 1 Device Hardware Fingerprint (systemHash).
 * - Any attempt to activate the same key on a different device returns:
 *   HTTP 403 { code: "RESELL_BLOCKED", error: "Resell not allowed, contact admin." }
 * - Returns an ECDSA P-256 signed certificate verified completely offline on subsequent launches.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Shopify-Hmac-Sha256'
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...CORS_HEADERS
    }
  });
}

function uint8ArrayToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function signPayload(payloadObj, privateJwkStr) {
  const jwk = typeof privateJwkStr === 'string' ? JSON.parse(privateJwkStr) : privateJwkStr;
  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const payloadJson = JSON.stringify(payloadObj);
  const encoded = new TextEncoder().encode(payloadJson);
  const signatureBuf = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoded);
  return {
    payloadJson,
    signature: uint8ArrayToBase64Url(new Uint8Array(signatureBuf))
  };
}

function generateKeyCode() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return `GA-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

async function verifyShopifyHmac(rawBody, hmacHeader, secret) {
  if (!hmacHeader || !secret) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody));
  let binary = '';
  const bytes = new Uint8Array(digest);
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary) === hmacHeader;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'GET' && pathname === '/') {
      return jsonResponse({ ok: true, service: 'GarmentsAddiction License Server' });
    }

    // 1. Public Buyer Activation Endpoint (First-Time Login -> Device Bind)
    if (request.method === 'POST' && pathname === '/activate') {
      let body;
      try {
        body = await request.json();
      } catch (e) {
        return jsonResponse({ error: 'Invalid request JSON.' }, 400);
      }

      const licenseKey = String(body?.licenseKey || '').trim().toUpperCase();
      const email = String(body?.email || '').trim().toLowerCase();
      const systemHash = String(body?.systemHash || '').trim();
      const deviceCode = String(body?.deviceCode || '').trim();
      const deviceLabel = String(body?.deviceLabel || '').trim();

      if (!licenseKey || !email || !systemHash) {
        return jsonResponse({ error: 'License key, email, and system ID are required.' }, 400);
      }

      const record = await env.LICENSES.get(`key:${licenseKey}`, 'json');
      if (!record || record.revoked) {
        return jsonResponse(
          { error: 'Invalid or revoked license key. Contact admin.', code: 'INVALID_KEY' },
          403
        );
      }

      if (record.email && record.email.toLowerCase() !== email) {
        return jsonResponse(
          { error: 'Resell not allowed, contact admin.', code: 'RESELL_BLOCKED' },
          403
        );
      }

      if (record.boundSystemHash && record.boundSystemHash !== systemHash) {
        return jsonResponse(
          { error: 'Resell not allowed, contact admin.', code: 'RESELL_BLOCKED' },
          403
        );
      }

      const now = new Date().toISOString();
      if (!record.boundSystemHash) {
        record.email = record.email || email;
        record.boundSystemHash = systemHash;
        record.boundDeviceCode = deviceCode;
        record.boundDeviceLabel = deviceLabel;
        record.activatedAt = now;
        await env.LICENSES.put(`key:${licenseKey}`, JSON.stringify(record));
      }

      const certificate = await signPayload(
        {
          licenseKey,
          email: record.email,
          systemHash,
          deviceCode,
          issuedAt: record.activatedAt || now,
          expiresAt: record.expiresAt || null
        },
        env.LICENSE_PRIVATE_JWK
      );

      return jsonResponse({ ok: true, certificate });
    }

    // 2. Automated Shopify Order Paid Webhook -> Generates 1-device license key
    if (request.method === 'POST' && pathname === '/shopify-order-webhook') {
      const rawBody = await request.text();
      const hmacHeader = request.headers.get('X-Shopify-Hmac-Sha256');
      if (env.SHOPIFY_WEBHOOK_SECRET) {
        const valid = await verifyShopifyHmac(rawBody, hmacHeader, env.SHOPIFY_WEBHOOK_SECRET);
        if (!valid) return jsonResponse({ error: 'Invalid Shopify webhook signature' }, 401);
      }

      const order = JSON.parse(rawBody || '{}');
      const buyerEmail = String(order.email || order.customer?.email || '').trim().toLowerCase();
      const key = generateKeyCode();
      const record = {
        key,
        email: buyerEmail,
        shopifyOrderId: order.id || null,
        boundSystemHash: null,
        createdAt: new Date().toISOString(),
        activatedAt: null,
        revoked: false
      };
      await env.LICENSES.put(`key:${key}`, JSON.stringify(record));
      return jsonResponse({ ok: true, licenseKey: key, email: buyerEmail });
    }

    // 3. Admin Endpoints (Bearer ADMIN_SECRET)
    const authHeader = request.headers.get('Authorization') || '';
    const isAdmin = Boolean(env.ADMIN_SECRET) && authHeader === `Bearer ${env.ADMIN_SECRET}`;
    if (!isAdmin) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    if (request.method === 'POST' && pathname === '/admin/issue-key') {
      const body = await request.json().catch(() => ({}));
      const key = String(body.licenseKey || generateKeyCode()).trim().toUpperCase();
      const record = {
        key,
        email: String(body.email || '').trim().toLowerCase(),
        boundSystemHash: null,
        createdAt: new Date().toISOString(),
        activatedAt: null,
        revoked: false,
        expiresAt: body.expiresAt || null
      };
      await env.LICENSES.put(`key:${key}`, JSON.stringify(record));
      return jsonResponse({ ok: true, record });
    }

    if (request.method === 'POST' && pathname === '/admin/reset-device') {
      const body = await request.json().catch(() => ({}));
      const key = String(body.licenseKey || '').trim().toUpperCase();
      const record = await env.LICENSES.get(`key:${key}`, 'json');
      if (!record) return jsonResponse({ error: 'Key not found' }, 404);
      record.boundSystemHash = null;
      record.boundDeviceCode = null;
      record.boundDeviceLabel = null;
      record.activatedAt = null;
      await env.LICENSES.put(`key:${key}`, JSON.stringify(record));
      return jsonResponse({ ok: true, record });
    }

    return jsonResponse({ error: 'Not found' }, 404);
  }
};
