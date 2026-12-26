/**
 * Google Authentication & Google Drive Access Configuration
 * Set VITE_GOOGLE_CLIENT_ID and VITE_GOOGLE_AUTH_BACKEND_URL in .env.local
 * or GitHub Repository Variables (Settings -> Secrets and variables -> Actions -> Variables).
 */

export const GOOGLE_CLIENT_ID =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_GOOGLE_CLIENT_ID) ||
  '139643066883-v12oao2h2pahq78l69etu2svan85hulb.apps.googleusercontent.com';

export const GOOGLE_AUTH_BACKEND_URL =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_GOOGLE_AUTH_BACKEND_URL) ||
  'https://script.google.com/macros/s/AKfycbzilFyEbxIiclS9hGUTdol3cKRm9_Fyk7GtUsmHb8fb3jknNFLTdCFIuNMvweAslXYBsw/exec';

export const ADMIN_CONTACT_EMAIL =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_ADMIN_CONTACT) || 'loomstudiow@gmail.com';

/**
 * Optional baked-in SHA-256 hashes of approved Google emails (lowercase).
 * Manage easily via: npm run auth:allow add buyer@gmail.com
 * When GOOGLE_AUTH_BACKEND_URL (Google Apps Script connected to your Google Doc) is set,
 * live Google Drive sharing permissions on that document are verified directly.
 */
export const AUTHORIZED_EMAIL_HASHES = [
  /*__GA_AUTH_HASHES_START__*/
  /*__GA_AUTH_HASHES_END__*/
];
