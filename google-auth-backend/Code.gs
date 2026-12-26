/**
 * GarmentsAddiction Google Apps Script Backend ($0 Free Forever)
 *
 * Automatically syncs website access with your Google Drive `plain.txt` sharing permissions!
 * - Only Google accounts granted access (Owner / Editor / Viewer) to `plain.txt` can log in.
 * - Email validation only — verified users can log in from any device.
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
    if (body.action !== 'verify' || !body.idToken) {
      return jsonOut({ allowed: false, code: 'BAD_REQUEST', error: 'Missing Google sign-in token.' });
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
        error: 'Access denied. Your Google email does not have access to plain.txt on Google Drive. Contact admin.'
      });
    }

    const isOwner = email === ownerEmail;

    return jsonOut({
      allowed: true,
      email: email,
      role: isOwner ? 'owner' : 'viewer'
    });
  } catch (err) {
    return jsonOut({ allowed: false, code: 'SERVER_ERROR', error: 'Verification error: ' + err.message });
  }
}
