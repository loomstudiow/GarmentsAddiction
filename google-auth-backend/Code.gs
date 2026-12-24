/**
 * GarmentsAddiction Google Apps Script Backend ($0 Free Forever)
 *
 * Automatically syncs website access with your Google Drive `plain.txt` sharing permissions!
 * - Only Google accounts granted access (Owner / Editor / Viewer) to `plain.txt` can log in.
 * - First login locks each viewer's Google account to 1 System Fingerprint (`systemHash`) to prevent reselling.
 * - If you remove someone from `plain.txt` in Google Drive, their website access stops immediately.
 */

const PLAIN_TXT_FILE_ID = '1oxgt8lQb_BNuYzb3Y6j1pzJPyEkmMJdm';
const GOOGLE_CLIENT_ID = '139643066883-v12oao2h2pahq78l69etu2svan85hulb.apps.googleusercontent.com';

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getAllowedDriveEmails() {
  const file = DriveApp.getFileById(PLAIN_TXT_FILE_ID);
  const ownerEmail = String(file.getOwner()?.getEmail() || '').trim().toLowerCase();
  const emails = new Set();
  if (ownerEmail) emails.add(ownerEmail);

  file.getViewers().forEach((u) => {
    const em = String(u.getEmail() || '').trim().toLowerCase();
    if (em) emails.add(em);
  });
  file.getEditors().forEach((u) => {
    const em = String(u.getEmail() || '').trim().toLowerCase();
    if (em) emails.add(em);
  });

  return { ownerEmail, emails };
}

function doGet() {
  return jsonOut({ ok: true, service: 'GarmentsAddiction Drive Auth Guard' });
}

function doPost(e) {
  try {
    const body = JSON.parse(e?.postData?.contents || '{}');
    if (body.action !== 'verify' || !body.idToken || !body.systemHash) {
      return jsonOut({ allowed: false, code: 'BAD_REQUEST', error: 'Missing Google token or device ID.' });
    }

    // 1. Verify Google ID token directly with Google
    const tokenResp = UrlFetchApp.fetch(
      'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(body.idToken),
      { muteHttpExceptions: true }
    );
    if (tokenResp.getResponseCode() !== 200) {
      return jsonOut({ allowed: false, code: 'INVALID_TOKEN', error: 'Invalid or expired Google sign-in.' });
    }

    const tokenInfo = JSON.parse(tokenResp.getContentText() || '{}');
    const isVerified = tokenInfo.email_verified === true || tokenInfo.email_verified === 'true';
    const email = String(tokenInfo.email || '').trim().toLowerCase();

    if (!isVerified || !email) {
      return jsonOut({ allowed: false, code: 'UNVERIFIED_EMAIL', error: 'Verified Google email required.' });
    }
    if (GOOGLE_CLIENT_ID && !GOOGLE_CLIENT_ID.startsWith('REPLACE_') && tokenInfo.aud !== GOOGLE_CLIENT_ID) {
      return jsonOut({ allowed: false, code: 'AUDIENCE_MISMATCH', error: 'Invalid Google OAuth client.' });
    }

    // 2. Check live Google Drive sharing list on plain.txt
    const { ownerEmail, emails } = getAllowedDriveEmails();
    if (!emails.has(email)) {
      return jsonOut({
        allowed: false,
        code: 'ACCESS_DENIED',
        error: 'Access denied. You do not have access to plain.txt on Google Drive — resell not allowed, contact admin.'
      });
    }

    const isOwner = email === ownerEmail;

    // 3. Anti-resell 1-device lock per buyer Google account (owner can use any device)
    if (!isOwner) {
      const props = PropertiesService.getScriptProperties();
      const lockKey = 'dev_' + email;
      const existingRaw = props.getProperty(lockKey);

      if (existingRaw) {
        const existing = JSON.parse(existingRaw);
        if (existing.systemHash && existing.systemHash !== body.systemHash) {
          return jsonOut({
            allowed: false,
            code: 'RESELL_BLOCKED',
            error: 'Resell not allowed, contact admin. This Google account is already locked to another system.'
          });
        }
      } else {
        props.setProperty(
          lockKey,
          JSON.stringify({
            systemHash: body.systemHash,
            deviceCode: body.deviceCode || '',
            deviceLabel: body.deviceLabel || '',
            boundAt: new Date().toISOString()
          })
        );
      }
    }

    return jsonOut({
      allowed: true,
      email: email,
      role: isOwner ? 'owner' : 'viewer'
    });
  } catch (err) {
    return jsonOut({ allowed: false, code: 'SERVER_ERROR', error: 'Verification error: ' + err.message });
  }
}

/**
 * Run directly from the Apps Script Editor if a legitimate buyer changes their PC/phone.
 */
function resetBuyerDevice(emailToReset) {
  const clean = String(emailToReset || '').trim().toLowerCase();
  if (!clean) return;
  PropertiesService.getScriptProperties().deleteProperty('dev_' + clean);
  Logger.log('Reset device lock for ' + clean);
}

/**
 * Run from the Apps Script Editor to inspect all bound user devices.
 */
function listBoundDevices() {
  const all = PropertiesService.getScriptProperties().getProperties();
  Logger.log(JSON.stringify(all, null, 2));
}
