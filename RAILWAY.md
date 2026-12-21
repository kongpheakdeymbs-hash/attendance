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
| `ADMIN_USERNAME` | the admin sign-in name, e.g. `kdey` (opens Admin and Check-in) |
| `ADMIN_PASSWORD` | the admin password (at least 4 characters; use a long one) |
| `STAFF_USERNAME` | optional: a check-in-only sign-in name, e.g. `staff` |
| `STAFF_PASSWORD` | optional: the password for that check-in account |
| `STAFF_ACCOUNTS` | optional: more check-in accounts, `name1:pass1,name2:pass2` |
| `STAFF_PIN` | old setting: used only when no admin account is set (sign in as `admin` with this PIN) |
| `PUBLIC_URL` | your public address from step 4, e.g. `https://attendance-production.up.railway.app` (no trailing slash) |
| `GMAIL_SCRIPT_URL` | the Web app URL of the Google Apps Script mail sender (see "Email" below) |
| `GMAIL_SCRIPT_SECRET` | the same secret word you typed in the script |
| `AGENDA_URL` | optional: agenda link (the ticket page uses /agenda.pdf when empty) |
| `TELEGRAM_URL` | optional: Telegram channel link for the button on the ticket page |

You don't need to set `PORT` or `DATA_DIR`.

## 4. Get the public link
1. Go to service → **Settings → Networking → Generate Domain**. You get `https://<name>.up.railway.app`.
2. Put that address in `PUBLIC_URL` (step 3). Railway redeploys automatically.
3. Optional: under **Custom Domain**, add `register.yourhospital.com` and create the CNAME record Railway shows you. Then update `PUBLIC_URL`.

## 5. Check it
- `https://YOUR-DOMAIN/` shows the registration form. Register yourself as a test.
- `https://YOUR-DOMAIN/?page=admin` → enter the PIN → approve yourself, then click **✉ Send QR card** on your row. You should receive the QR card email.
- `https://YOUR-DOMAIN/?page=checkin` → scan the QR from your phone.
- Delete your test row in Admin, then share the form link on Facebook.

## Updating later
Push to the `main` branch on GitHub, and Railway redeploys by itself. The data on the volume is kept.

## Backup
In Admin, use **Download all (CSV/Excel)**. Do it before the event and after each day.

## Email: sending the QR card

Railway blocks SMTP (Gmail) on the Free, Trial and Hobby plans (<https://docs.railway.com/networking/outbound-networking>),
so the app sends through a small Google Apps Script that runs in the hospital Gmail account.

1. Sign in to Google as `luangme.hospital@gmail.com` and open <https://script.google.com>. Click **New project**.
2. Delete what is in `Code.gs` and paste all of [`apps-script/GmailSender.gs`](apps-script/GmailSender.gs).
3. On the line `const SECRET = 'CHANGE-ME';` replace `CHANGE-ME` with your own secret word (letters and numbers, 12+ characters). Click **Save**.
4. In the function menu at the top, pick `testSend` and click **Run**. Allow the permissions
   (if Google says "Google hasn't verified this app", click **Advanced → Go to … (unsafe)**: it is your own script). You get a test email.
5. **Deploy → New deployment →** gear icon **→ Web app**. Execute as: **Me**. Who has access: **Anyone**. **Deploy**, then copy the **Web app URL**.
6. In Railway → Variables add `GMAIL_SCRIPT_URL` (the URL) and `GMAIL_SCRIPT_SECRET` (the secret word). Delete `BREVO_API_KEY` if it is there. Click **Deploy**.
7. Deploy Logs should say `Email: sending with gmail-script from luangme.hospital@gmail.com`.

Approving does not send email. In Admin, click **✉ Send QR card** on a row, or tick people and click **✉ Send QR card to selected**. They get an email from the hospital Gmail with their pass (the event card with their QR code and name), also attached as a JPG.
A free Gmail account can send to about **100 people a day** this way, so the "registration received" email is switched off to save the quota
(the form already shows the status link). If more than 100 are approved in one day, the rest show **FAILED** in Admin: press **Resend QR** for them the next day.
If you change the script later, use **Deploy → Manage deployments → Edit → New version** so the URL stays the same.

Other options: `BREVO_API_KEY` (+ `MAIL_FROM`), `RESEND_API_KEY` (needs your own domain), or `SMTP_USER`/`SMTP_PASS` on Railway Pro.

## Backup to Google Sheet (works even without a volume)

When `GMAIL_SCRIPT_URL` and `GMAIL_SCRIPT_SECRET` are set, the app copies all registrations to a Google Sheet in the hospital Google account
a few seconds after every change. When the app starts with an empty database (for example after a redeploy without a volume), it restores
everything from that sheet before taking new registrations. Admin shows "☁ Backed up to Google Sheet" with a link to the sheet.
Don't edit that sheet by hand: it is overwritten on every change. Set `BACKUP=off` to disable.
