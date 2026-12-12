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
| `BREVO_API_KEY` | Brevo API key, for emailing the QR pass on approval (see "Email" below) |
| `MAIL_FROM` | `luangme.hospital@gmail.com` (must be a verified sender in Brevo) |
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

## Email: QR pass sent automatically on approval

Railway blocks SMTP (Gmail) on the Free, Trial and Hobby plans, so the app sends through Brevo's HTTPS API instead
(free, 300 emails a day). See <https://docs.railway.com/networking/outbound-networking>.

1. Create a free account at <https://www.brevo.com>.
2. **Senders, Domains & Dedicated IPs → Senders → Add a sender**: `luangme.hospital@gmail.com`, then click the link Brevo emails you.
3. **SMTP & API → API Keys → Generate a new API key**. Copy it.
4. In Railway → Variables, add `BREVO_API_KEY` (the key) and `MAIL_FROM=luangme.hospital@gmail.com`, and make sure `PUBLIC_URL` is set. Click **Deploy** in the "Apply changes" bar.
5. Deploy Logs should say `Email: sending with brevo from luangme.hospital@gmail.com`.

When you approve someone in Admin, they get an email with their pass (the event card with their QR code and name), also attached as a JPG.
Alternatives: `RESEND_API_KEY` (needs your own domain), or `SMTP_USER`/`SMTP_PASS` with a Gmail App Password on Railway Pro.
