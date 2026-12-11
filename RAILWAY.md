# Deploy on Railway (step by step)

The app is ready for Railway. It reads `PORT` (Railway sets this), keeps the database at `DATA_DIR=/data`, uses the `Dockerfile`, and answers on `/healthz` for health checks.

## 1. Create the service from GitHub
1. Go to <https://railway.com>, sign in with GitHub, and click **New Project → Deploy from GitHub repo**.
2. Pick **kongpheakdeymbs-hash/attendance**. Railway sees `railway.json` and builds with the Dockerfile.
3. The first deploy stops with "Set STAFF_PIN". That's expected, so continue to step 2.

## 2. Add a Volume (this keeps your registrations)
1. Open the service, then right-click the canvas (or press ⌘K / Ctrl+K) → **Add Volume**, and attach it to this service.
2. Set the **Mount path** to `/data`.

Without the volume, every redeploy deletes the database.

## 3. Set the variables (service → Variables)
| Name | Value |
|---|---|
| `STAFF_PIN` | a 6+ digit PIN for staff/admin, e.g. `582917` |
| `PUBLIC_URL` | your public address from step 4, e.g. `https://attendance-production.up.railway.app` (no trailing slash) |
| `SMTP_USER` | `luangme.hospital@gmail.com` |
| `SMTP_PASS` | the Gmail **App Password** (16 letters), from <https://myaccount.google.com/apppasswords> (needs 2-Step Verification) |
| `AGENDA_URL` | optional: agenda link |

You don't need to set `PORT` or `DATA_DIR`.

## 4. Get the public link
1. Go to service → **Settings → Networking → Generate Domain**. You get `https://<name>.up.railway.app`.
2. Put that address in `PUBLIC_URL` (step 3). Railway redeploys automatically.
3. Optional: under **Custom Domain**, add `register.yourhospital.com` and create the CNAME record Railway shows you. Then update `PUBLIC_URL`.

## 5. Check it
- `https://YOUR-DOMAIN/` shows the registration form. Register yourself as a test.
- `https://YOUR-DOMAIN/?page=admin` → enter the PIN → approve yourself. You should receive the QR email.
- `https://YOUR-DOMAIN/?page=checkin` → scan the QR from your phone.
- Delete your test row in Admin, then share the form link on Facebook.

## Updating later
Push to the `main` branch on GitHub, and Railway redeploys by itself. The data on the volume is kept.

## Backup
In Admin, use **Download all (CSV/Excel)**. Do it before the event and after each day.
