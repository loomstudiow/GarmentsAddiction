# Google Drive `plain.txt` + Google Sign-In Anti-Resell Setup

Your workflow:
1. Create a file named **`plain.txt`** on your Google Drive containing your live website URL:
   `https://loomstudiow.github.io/GarmentsAddiction/`
2. Share **`plain.txt`** **only** with the buyer's Gmail address when they request access (tip: in Google Drive Share settings -> Gear icon -> uncheck *"Viewers and commenters can see the option to download, print, and copy"*).
3. Set up the two free Google pieces below so **only accounts on `plain.txt`** can log into the website, and each account locks to **1 device** to stop reselling:

---

## Step 1: Get a Free Google OAuth Client ID (2 mins)
1. Go to [Google Cloud Console](https://console.cloud.google.com/) -> create/select a project -> **APIs & Services -> Credentials**.
2. Click **Create Credentials -> OAuth client ID -> Web application**.
3. Under **Authorized JavaScript origins**, add:
   - `https://loomstudiow.github.io`
   - `http://localhost:3000` *(for local testing)*
4. Copy your **Client ID** (`xxxxx.apps.googleusercontent.com`).

---

## Step 2: Connect `plain.txt` with Google Apps Script (Free, 2 mins)
1. Copy the File ID of your `plain.txt` from its Google Drive share URL:
   `https://drive.google.com/file/d/<THIS_IS_YOUR_FILE_ID>/view`
2. Go to [Google Apps Script](https://script.google.com/) -> **New project**.
3. Paste the code from `google-auth-backend/Code.gs` and fill in:
   - `PLAIN_TXT_FILE_ID = '<YOUR_FILE_ID>'`
   - `GOOGLE_CLIENT_ID = '<YOUR_CLIENT_ID>'`
4. Click **Deploy -> New deployment -> Web app**:
   - **Execute as:** `Me` (your Google account that owns `plain.txt`)
   - **Who has access:** `Anyone` *(safe because `doPost` verifies every caller's Google OAuth ID token against `oauth2.googleapis.com/tokeninfo` and `plain.txt` Drive permissions!)*
5. Approve Google Drive read permission once and copy the **Web app URL** (`https://script.google.com/macros/s/.../exec`).

---

## Step 3: Add Variables to GitHub Pages
In your GitHub repository (`https://github.com/loomstudiow/GarmentsAddiction`):
Go to **Settings -> Secrets and variables -> Actions -> Variables -> New repository variable**:
- `VITE_GOOGLE_CLIENT_ID` = your Google OAuth Client ID
- `VITE_GOOGLE_AUTH_BACKEND_URL` = your Apps Script Web app URL
- `VITE_ADMIN_CONTACT` = your support email (e.g. `loomstudiow@gmail.com`)

Push or re-run the **Deploy to GitHub Pages** workflow! From now on:
- Granting someone access to `plain.txt` in Google Drive automatically allows their Google account to sign in.
- Removing them from `plain.txt` in Google Drive immediately revokes their website access.
- Sharing a Gmail login on a second computer/phone throws **"Resell not allowed, contact admin."**

*(Optional extra layer: you can also bake SHA-256 email hashes directly into `src/config/authConfig.js` with `npm run auth:allow add buyer@gmail.com`.)*
