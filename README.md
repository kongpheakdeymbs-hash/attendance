# Workshop registration + attendance (website + SQLite)

This is for the Luang Mè Hospital Live Surgical Workshop, 22–23 January 2027, with about 200 participants.

It is one small Node.js website with one SQLite database file. There is nothing else to install.

| Page | Address | Who uses it |
|---|---|---|
| Registration form (Khmer + English) | `https://YOUR-SITE/` | Public, post it on Facebook |
| Status / QR ticket | `https://YOUR-SITE/?page=ticket&id=LM27-XXXXXX` | Registrant: shows "pending" until you approve, then the QR code |
| Attendance desk | `https://YOUR-SITE/?page=checkin` | Staff, PIN |
| Admin | `https://YOUR-SITE/?page=admin` | Organisers, PIN |

## What it does

- **Form:** has the same questions as your Google Form, with conditional sections:
  - Doctor or Other → workplace, public/private, role (Other also asks to specify the position)
  - Medical student → university (UHS, HSI RCAF, IU, UP, NU, other) and year 5–8
  - Specialist resident → university (UHS, IU, other), specialty, and year 1–4
- **Duplicates:** the same email or phone can't register twice. `+855 12…` and `012…` count as the same phone.
- **Approval before QR:** new registrations are **⏳ Pending**. The person sees "waiting for approval", gets a registration number and a status link, and receives a "registration received" email. **They get no QR yet.**
  - In Admin you **✔ Approve** or **✖ Reject**, either one by one or by ticking rows and using **Approve selected**. Use **Select all pending shown** to approve everyone in a filter at once.
  - When approved, their status link starts showing the QR card. Approving sends **no email**: when you're ready, use **✉ Send QR card** (one person) or **✉ Send QR card to selected** in Admin. Emails go out in the background, about one every 1.5 seconds.
  - When rejected, no email is sent. Their status link says "not approved, please call 085 222 565". You can still approve them later.
  - At the door, a pending or rejected person **cannot be checked in**. Staff see ⛔ and an **"Approve now & check in"** button for walk-ins you decide to accept.
- **Check-in for each day:** staff choose Day 1 or Day 2, which is picked automatically on 22/23 Jan, then scan. The check-in time is recorded in Cambodia time, along with the staff name.
- **Admin:** totals (registered, pending / approved / rejected, checked in on each day, attended both days, by position), search and filters (for example "attended Day 1 only" or "attended both days"), CSV download that opens in Excel with Khmer intact, close/open registration, send QR card (one or selected), test email, and delete.

## Run it on your computer (to try it)

You need Node.js 22 or newer (<https://nodejs.org>).

```bash
cp .env.example .env        # then edit .env: set STAFF_PIN at least
npm install
npm start                   # open http://localhost:3000
```

## Put it online

The database is one file, `data/workshop.db`. **The host must keep this file** between restarts and deploys, which means it needs a "persistent disk" or "volume". Free plans without a disk will lose your registrations.

### Option A: small VPS (recommended; cheapest, and you control the data)

Any Ubuntu VPS works, from DigitalOcean, Vultr, Linode, Hetzner or a Cambodian provider. The smallest plan is plenty for 200 people.

```bash
# on the server, as a normal user with sudo
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs caddy
git clone <your repo> workshop  # or upload this folder with scp
cd workshop && npm install --omit=dev
cp .env.example .env && nano .env   # STAFF_PIN, PUBLIC_URL, SMTP_*
sudo npm i -g pm2
pm2 start npm --name workshop -- start && pm2 save && pm2 startup
```

For HTTPS, point a domain or subdomain (for example `register.luangme.com`) at the server's IP, then put this in `/etc/caddy/Caddyfile`:

```
register.luangme.com {
    reverse_proxy localhost:3000
}
```

Then run `sudo systemctl reload caddy`. Caddy gets the HTTPS certificate automatically. HTTPS is needed for the phone camera scanner.

### Option B: Railway

Full steps are in [RAILWAY.md](RAILWAY.md). In short:

1. In Railway, choose **New Project → Deploy from GitHub repo** and pick this repo. It builds with the `Dockerfile` (see `railway.json`).
2. Add a **Volume** to the service, mounted at **`/data`**. This keeps the database between deploys.
3. Under **Variables**, set `STAFF_PIN`, `PUBLIC_URL` and the email values (`GMAIL_SCRIPT_URL` + `GMAIL_SCRIPT_SECRET` on Railway, see RAILWAY.md). Railway sets `PORT` itself, and `DATA_DIR` is already `/data`.
4. Under **Settings → Networking**, click **Generate Domain**, then put that address in `PUBLIC_URL`.

### Option C: Render

Create a **Web Service** from the repo, using Docker. Choose a paid instance type, because free instances cannot have a disk. Add a **Disk** mounted at `/data`, then set the same environment variables as for Railway.

## Email (optional, recommended)

On Railway (Free/Hobby), send from the hospital Gmail through Google Apps Script: see **RAILWAY.md → Email**. Approved people get their pass (event card + QR + name) automatically.

On a server that allows SMTP, you can use the hospital Gmail with an **App Password**:

1. Turn on 2-Step Verification for the Google account.
2. Go to <https://myaccount.google.com/apppasswords> and create a password.
3. Put it in `SMTP_PASS`, and the Gmail address in `SMTP_USER`.

Gmail SMTP allows roughly 500 emails a day, which is enough for 200 registrations plus resends. If email isn't set up, approved people can only get their QR from their status link, so make sure they saved it (it's shown after registering). You or your team can also read the registration number to them by phone.

## On the event days (200 people)

- Use **2–3 staff phones at the door** in the morning. Each one opens `/?page=checkin`, enters the PIN and the staff member's name, and stays signed in. A scan takes about 2–3 seconds, so 200 people take roughly 10–15 minutes per phone. Several phones can scan at the same time.
- There are 4 ways to record a person:
  1. **📷 Scan QR**, the in-page camera
  2. The **phone's normal camera app**: scan the QR and tap the link. It opens the desk page and records the person in the currently selected mode.
  3. A **handheld USB/Bluetooth barcode scanner**: click in the "Code" box and scan
  4. **Search** by name or phone if someone has no QR
- The screen shows green ✅ when someone is checked in, and orange ⚠️ when they were already checked in that day. **Undo** fixes mistakes.

## Backup and export

- From the admin page, use **Download all (CSV/Excel)**, or open `https://YOUR-SITE/api/export.csv?pin=YOUR_PIN` directly.
- Back up the database by copying `data/workshop.db`. Do it at least before and after each event day. For example, on a VPS: `sqlite3 data/workshop.db ".backup backup-$(date +%F).db"`.

## Security notes

- Keep the PIN private and change it after the event. To change it, edit `.env` and restart.
- The check-in and admin pages are useless without the PIN, and all data access is checked on the server.
- The form has a simple anti-spam trap and a limit of 60 registrations per 10 minutes from one network.

## Pass design

`assets/card.jpg` is the pass background (1063×1535). `card.js` puts the QR code in the middle and the name in the yellow frame,
using the fonts in `assets/fonts` (Noto Sans / Noto Sans Khmer, SIL Open Font License). To change the design, replace the image with one of the same size and layout.
