# Free-Tier License Activation Server (Cloudflare Workers + KV)

Runs on Cloudflare's **Free Plan** ($0/month for up to 100,000 requests/day).

## 1. Local Development & Testing (No Account Needed)
Issue buyer keys or run the local activation server right away:

```powershell
# Start local activation server on http://localhost:8787
npm.cmd run license:serve

# Issue a buyer license key
npm.cmd run license:issue buyer@example.com

# List keys and bound devices
npm.cmd run license:list

# Reset a device lock or revoke a resold key
node scripts/license-admin.mjs reset GA-XXXX-XXXX-XXXX
node scripts/license-admin.mjs revoke GA-XXXX-XXXX-XXXX
```

Default seeded test key stored locally in `license-server/.secrets/licenses.json`: `GA-STARTER-0001`.

## 2. Deploy Free Production Server on Cloudflare
1. Install Wrangler: `npm i -g wrangler` and run `wrangler login`.
2. Create free KV storage inside `license-server/`:
   `wrangler kv namespace create LICENSES`
   Paste the returned `id` into `license-server/wrangler.toml`.
3. Upload secrets (from `license-server/.secrets/` — **never** commit these files):
   - `wrangler secret put LICENSE_PRIVATE_JWK` (paste `license-server/.secrets/private-jwk.json`)
   - `wrangler secret put ADMIN_SECRET` (paste `license-server/.secrets/admin-secret.txt`)
4. Deploy:
   `wrangler deploy` -> outputs e.g. `https://garmentsaddiction-license.<your-subdomain>.workers.dev`.
5. Build the Shopify ZIP pointing to your Worker URL:
   `$env:VITE_LICENSE_API_URL="https://garmentsaddiction-license.<your-subdomain>.workers.dev"; npm.cmd run build:shopify`
