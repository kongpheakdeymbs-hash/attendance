/**
 * Luang Mè Hospital – Live Surgical Workshop 2027
 * Registration (with admin approval) + QR check-in attendance – Node.js + SQLite.
 *
 * Pages:  /                         registration form (Khmer + English)
 *         /?page=ticket&id=LM27-..  registrant's QR ticket
 *         /?page=checkin            staff check-in (username + password)
 *         /?page=admin              staff dashboard, CSV / Excel export (admin username + password)
 */
'use strict';
const express = require('express');
const Database = require('better-sqlite3');
const { cardFor } = require('./card');
const { startBackup, backupState } = require('./backup');
const nodemailer = require('nodemailer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// ------------------------------------------------------------- settings
const ENV = process.env;
const PORT = Number(ENV.PORT || 3000);
// On Railway, an attached volume always wins, wherever it is mounted.
const DATA_DIR = ENV.RAILWAY_VOLUME_MOUNT_PATH || ENV.DATA_DIR || path.join(__dirname, 'data');
// Without a volume on Railway, the database lives inside the container and is wiped by every deploy.
// Checked two ways: Railway's volume variable, and whether DATA_DIR (or a parent) is really a mounted disk.
function isMounted(dir) {
  try {
    const mounts = fs.readFileSync('/proc/self/mountinfo', 'utf8').split('\n').map(l => l.split(' ')[4]).filter(Boolean);
    const abs = path.resolve(dir);
    return mounts.some(m => m !== '/' && (abs === m || abs.startsWith(m + '/')));
  } catch (e) { return false; }
}
const ON_RAILWAY = !!(ENV.RAILWAY_ENVIRONMENT || ENV.RAILWAY_PROJECT_ID || ENV.RAILWAY_SERVICE_ID);
const DATA_AT_RISK = ON_RAILWAY && !ENV.RAILWAY_VOLUME_MOUNT_PATH && !isMounted(DATA_DIR);
// ------------------------------------------------------------- staff accounts
// Admin and check-in pages need a username + password. Accounts come only from Railway Variables:
//   ADMIN_USERNAME + ADMIN_PASSWORD   -> admin dashboard and check-in
//   STAFF_USERNAME + STAFF_PASSWORD   -> check-in only
//   STAFF_ACCOUNTS = "name1:pass1,name2:pass2"  -> more check-in accounts (optional)
// If no admin account is set, the old STAFF_PIN still works as the password for username "admin".
const STAFF_PIN = ENV.STAFF_PIN || '';
const ACCOUNTS = {};
function addAccount(user, pass, role) {
  user = String(user || '').trim().toLowerCase(); pass = String(pass || '');
  if (!user || pass.length < 4) return;
  if (!ACCOUNTS[user] || role === 'admin') ACCOUNTS[user] = { pass, role };
}
addAccount(ENV.ADMIN_USERNAME, ENV.ADMIN_PASSWORD, 'admin');
if (!Object.values(ACCOUNTS).some(a => a.role === 'admin') && STAFF_PIN.length >= 4) addAccount('admin', STAFF_PIN, 'admin');
addAccount(ENV.STAFF_USERNAME, ENV.STAFF_PASSWORD, 'staff');
String(ENV.STAFF_ACCOUNTS || '').split(',').forEach(x => { const i = x.indexOf(':'); if (i > 0) addAccount(x.slice(0, i), x.slice(i + 1), 'staff'); });
const AUTH_OK = Object.keys(ACCOUNTS).length > 0;
console.log('Staff accounts: ' + (AUTH_OK ? Object.entries(ACCOUNTS).map(([u, a]) => u + ' (' + a.role + ')').join(', ')
  : 'NONE. Set ADMIN_USERNAME + ADMIN_PASSWORD in Railway Variables. Admin and check-in are LOCKED.'));
// Sign-in tokens are signed with a key made from the accounts, so changing a password signs everyone out.
const AUTH_KEY = crypto.createHash('sha256').update('lm-auth|' + JSON.stringify(ACCOUNTS) + '|' + (ENV.GMAIL_SCRIPT_SECRET || '')).digest();
const TOKEN_DAYS = 30;
const sign = s => crypto.createHmac('sha256', AUTH_KEY).update(s).digest('base64url');
function makeToken(user, role) {
  const body = Buffer.from(JSON.stringify({ u: user, r: role, e: Date.now() + TOKEN_DAYS * 864e5 })).toString('base64url');
  return body + '.' + sign(body);
}
const FAILS = new Map(); // ip -> { n, t }
function safeEq(a, b) { a = Buffer.from(String(a)); b = Buffer.from(String(b)); return a.length === b.length && crypto.timingSafeEqual(a, b); }

// Accepts https://t.me/x, t.me/x, @x or x and returns a full https link (or '' when empty).
function tgLink(v) {
  v = String(v || '').trim().replace(/^["']|["']$/g, '');
  if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v;
  if (/^(t\.me|telegram\.me)\//i.test(v)) return 'https://' + v;
  return 'https://t.me/' + v.replace(/^@/, '');
}

const CONFIG = {
  TIMEZONE: 'Asia/Phnom_Penh',
  DAY1: '2027-01-22',
  DAY2: '2027-01-23',
  ID_PREFIX: 'LM27-',
  EVENT_KH: 'ភាពជាក់លាក់ ជំនាញ និងបច្ចេកវិទ្យាចុងក្រោយដើម្បីអភិវឌ្ឍន៍បច្ចេកទេសការវះកាត់ជំងឺក្រួសប្រព័ន្ធផ្លូវទឹកនោមនៅកម្ពុជា',
  EVENT_EN: 'Live Surgical Workshop: Precision, Skill, and Latest Technology: Shaping the Future of Stone Surgery in Cambodia',
  VENUE_KH: 'មន្ទីរពេទ្យ ហ្លួង ម៉ែ (សហសាល)',
  VENUE_EN: 'Luang Mè Hospital',
  CONTACT_PHONE: '085 222 565',
  CONTACT_EMAIL: 'luangme.hospital@gmail.com',
  FACEBOOK_URL: 'https://www.facebook.com/share/19KTob2PWk/?mibextid=wwXIfr',
  AGENDA_URL: ENV.AGENDA_URL || '',
  // Buttons under the pass on the approved ticket page (empty = button hidden).
  TICKET_AGENDA_URL: ENV.AGENDA_URL || '/agenda.pdf',
  TELEGRAM_URL: tgLink(ENV.TELEGRAM_URL || ENV.TELEGRAM_LINK || ENV.TELEGRAM || ''),
  EVENT_FACEBOOK_URL: ENV.EVENT_FACEBOOK_URL || 'https://www.facebook.com/share/1J69jebdvm/?mibextid=wwXIfr'
};

// ------------------------------------------------------------- database
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, 'workshop.db'));
console.log('Volume check: RAILWAY_VOLUME_MOUNT_PATH=' + (ENV.RAILWAY_VOLUME_MOUNT_PATH || '(none)') + ', ' + DATA_DIR + ' mounted=' + isMounted(DATA_DIR));
console.log('Telegram button: ' + (CONFIG.TELEGRAM_URL || 'OFF (set TELEGRAM_URL in Railway Variables)'));
console.log('Database: ' + path.join(DATA_DIR, 'workshop.db') + (DATA_AT_RISK
  ? (ENV.GMAIL_SCRIPT_URL ? '  (no Railway volume: relying on the Google Sheet backup)'
    : '  !!! NO RAILWAY VOLUME: registrations will be DELETED on the next deploy. Add a volume (see RAILWAY.md).')
  : ''));
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS registrations (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  name_kh TEXT NOT NULL,
  name_latin TEXT NOT NULL,
  gender TEXT NOT NULL,
  dob TEXT NOT NULL,
  phone TEXT NOT NULL,
  phone_norm TEXT NOT NULL UNIQUE,
  position TEXT NOT NULL,
  university TEXT DEFAULT '',
  year TEXT DEFAULT '',
  specialty TEXT DEFAULT '',
  workplace TEXT DEFAULT '',
  sector TEXT DEFAULT '',
  role TEXT DEFAULT '',
  position_other TEXT DEFAULT '',
  d1_in TEXT DEFAULT '', d1_in_by TEXT DEFAULT '',
  d2_in TEXT DEFAULT '', d2_in_by TEXT DEFAULT '',
  email_sent TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
INSERT OR IGNORE INTO settings VALUES ('reg_open', 'true');
`);
// Approval columns (added safely to older databases too).
{
  const cols = db.prepare('PRAGMA table_info(registrations)').all().map(c => c.name);
  if (!cols.includes('status')) db.exec("ALTER TABLE registrations ADD COLUMN status TEXT NOT NULL DEFAULT 'pending'");
  if (!cols.includes('decided_at')) db.exec("ALTER TABLE registrations ADD COLUMN decided_at TEXT DEFAULT ''");
  if (!cols.includes('decided_by')) db.exec("ALTER TABLE registrations ADD COLUMN decided_by TEXT DEFAULT ''");
  for (const c of ['d1_out', 'd1_out_by', 'd2_out', 'd2_out_by', 'license'])
    if (!cols.includes(c)) db.exec(`ALTER TABLE registrations ADD COLUMN ${c} TEXT DEFAULT ''`);
}
const STATUS_LABEL = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected' };

// Column list used for the admin table and the export (label -> db column).
const EXPORT_COLS = [
  ['ID', 'id'], ['Status', 'status'], ['Registered at', 'created_at'], ['Email', 'email'], ['Name (Khmer)', 'name_kh'],
  ['Name (Latin)', 'name_latin'], ['Gender', 'gender'], ['Date of birth', 'dob'], ['Phone', 'phone'],
  ['Position', 'position'], ['University / Institute', 'university'], ['Year of study', 'year'],
  ['Specialty', 'specialty'], ['Workplace', 'workplace'], ['Medical license no.', 'license'], ['Public / Private', 'sector'], ['Role', 'role'],
  ['Position (other)', 'position_other'],
  ['Day 1 check-in', 'd1_in'], ['Day 1 check-out', 'd1_out'], ['Day 2 check-in', 'd2_in'], ['Day 2 check-out', 'd2_out'],
  ['Day 1 checked in by', 'd1_in_by'], ['Day 1 checked out by', 'd1_out_by'],
  ['Day 2 checked in by', 'd2_in_by'], ['Day 2 checked out by', 'd2_out_by'],
  ['Approved/rejected at', 'decided_at'], ['Approved/rejected by', 'decided_by'],
  ['Email sent', 'email_sent']
];

const isRegOpen = () => db.prepare("SELECT value FROM settings WHERE key='reg_open'").get().value !== 'false';

// ------------------------------------------------------------- helpers
function fmt(d, withTime) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: CONFIG.TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(d).map(x => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  return withTime ? `${date} ${p.hour}:${p.minute}:${p.second}` : date;
}
const now = () => fmt(new Date(), true);
const today = () => fmt(new Date(), false);
const clean = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const normPhone = p => String(p || '').replace(/\D/g, '').replace(/^855/, '0');
const normEmail = e => String(e || '').trim().toLowerCase();
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function newId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    let s = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) s += chars[bytes[i] % chars.length];
    const id = CONFIG.ID_PREFIX + s;
    if (!db.prepare('SELECT 1 FROM registrations WHERE id=?').get(id)) return id;
  }
}
function extractId(raw) {
  const s = String(raw || '').trim().toUpperCase();
  const m = s.match(/LM27-[A-Z0-9]{6}/);
  return m ? m[0] : s;
}
const getRow = id => db.prepare('SELECT * FROM registrations WHERE id=?').get(extractId(id));

/** Checks a sign-in token; role 'admin' pages need an admin account. Returns { u, r }. */
function checkPin(token, need) {
  if (!AUTH_OK) throw new UserError('No staff accounts yet. Add ADMIN_USERNAME and ADMIN_PASSWORD in Railway → Variables.');
  const t = String(token || ''), i = t.lastIndexOf('.');
  let who = null;
  if (i > 0 && safeEq(sign(t.slice(0, i)), t.slice(i + 1))) {
    try { who = JSON.parse(Buffer.from(t.slice(0, i), 'base64url').toString()); } catch (e) { who = null; }
  }
  if (!who || who.e < Date.now() || !ACCOUNTS[who.u] || ACCOUNTS[who.u].role !== who.r) throw new UserError('Please sign in again / សូមចូលម្តងទៀត');
  if (need === 'admin' && who.r !== 'admin') throw new UserError('This account cannot open the admin dashboard / គណនីនេះមិនអាចចូលផ្ទាំងគ្រប់គ្រងបានទេ');
  return who;
}
class UserError extends Error {}

const POSITION_LABEL = {
  professor: 'សាស្ត្រាចារ្យ / Professor',
  specialist: 'វេជ្ជបណ្ឌិតឯកទេស / Specialist doctor',
  doctor: 'វេជ្ជបណ្ឌិត / Doctor',
  resident: 'និស្សិតឯកទេស / Specialist resident',
  student: 'និស្សិតវេជ្ជសាស្រ្ត / Medical student',
  other: 'ផ្សេងៗ / Other'
};
const STUDENT_UNIS = ['UHS', 'HSI RCAF', 'IU', 'UP', 'NU', 'other'];
const RESIDENT_UNIS = ['UHS', 'IU', 'other'];

function summary(r) {
  const detail = [r.university, r.year ? 'Year ' + r.year : '', r.specialty, r.workplace, r.role, r.position_other]
    .filter(Boolean).join(' · ');
  return {
    id: r.id, nameKh: r.name_kh, nameLatin: r.name_latin, gender: r.gender, phone: r.phone, email: r.email,
    position: r.position, detail, status: r.status,
    day1: r.d1_in, day2: r.d2_in, day1Out: r.d1_out || '', day2Out: r.d2_out || ''
  };
}

// ------------------------------------------------------------- email (optional)
// Ways to send, first one configured wins:
//   GMAIL_SCRIPT_URL + GMAIL_SCRIPT_SECRET – the hospital Gmail, through the Google Apps Script
//                    in apps-script/GmailSender.gs (free, works on every Railway plan, ~100 emails/day)
//   BREVO_API_KEY  – Brevo HTTPS API (works on every Railway plan; free 300 emails/day)
//   RESEND_API_KEY – Resend HTTPS API (needs your own verified domain)
//   SMTP_USER/PASS – SMTP, e.g. Gmail app password (Railway allows SMTP only on Pro plan)
const MAIL_FROM = ENV.MAIL_FROM || ENV.SMTP_FROM || ENV.SMTP_USER || 'luangme.hospital@gmail.com';
const MAIL_NAME = ENV.MAIL_FROM_NAME || 'Luang Mè Hospital';
const smtp = ENV.SMTP_USER && ENV.SMTP_PASS ? nodemailer.createTransport({
  host: ENV.SMTP_HOST || 'smtp.gmail.com',
  port: Number(ENV.SMTP_PORT || 465),
  secure: Number(ENV.SMTP_PORT || 465) === 465,
  auth: { user: ENV.SMTP_USER, pass: ENV.SMTP_PASS }
}) : null;
const GSCRIPT_URL = /^https:\/\/script\.google(usercontent)?\.com\//.test(ENV.GMAIL_SCRIPT_URL || '') ? ENV.GMAIL_SCRIPT_URL.trim() : '';
if (ENV.GMAIL_SCRIPT_URL && !GSCRIPT_URL) console.warn('GMAIL_SCRIPT_URL ignored: it should start with https://script.google.com/');
if (GSCRIPT_URL && !ENV.GMAIL_SCRIPT_SECRET) console.warn('GMAIL_SCRIPT_URL is set but GMAIL_SCRIPT_SECRET is missing.');
// A Brevo key is ~90 characters; ignore a half-pasted one such as "xkeysib-".
const BREVO_OK = (ENV.BREVO_API_KEY || '').trim().length > 30;
if (ENV.BREVO_API_KEY && !BREVO_OK) console.warn('BREVO_API_KEY ignored: it looks incomplete.');
const MAIL_WARN = [
  ENV.GMAIL_SCRIPT_URL && !GSCRIPT_URL ? 'GMAIL_SCRIPT_URL must start with https://script.google.com/ (no quotes or spaces).' : '',
  GSCRIPT_URL && !ENV.GMAIL_SCRIPT_SECRET ? 'GMAIL_SCRIPT_SECRET is missing.' : ''
].filter(Boolean).join(' ');
const MAIL_PROVIDER = GSCRIPT_URL && ENV.GMAIL_SCRIPT_SECRET ? 'gmail-script' : BREVO_OK ? 'brevo' : ENV.RESEND_API_KEY ? 'resend' : smtp ? 'smtp' : '';
const mailer = !!MAIL_PROVIDER;
console.log(mailer ? 'Email: sending with ' + MAIL_PROVIDER + ' from ' + MAIL_FROM
  : 'Email is OFF (set GMAIL_SCRIPT_URL + GMAIL_SCRIPT_SECRET, BREVO_API_KEY, RESEND_API_KEY or SMTP_USER/SMTP_PASS). QR still shows on the status page.');
// The "registration received" email. Off by default with the Gmail script, to save its daily quota
// for the QR passes. Set SEND_RECEIVED_EMAIL=yes or =no to override.
const SEND_RECEIVED = ENV.SEND_RECEIVED_EMAIL ? /^(1|yes|true|on)$/i.test(ENV.SEND_RECEIVED_EMAIL) : MAIL_PROVIDER !== 'gmail-script';

/**
 * Send one email. html may use {{LOGO}} and {{CARD}} for images:
 * SMTP embeds them inline; the HTTPS APIs load them from this site (PUBLIC_URL).
 * card: optional JPEG Buffer of the participant pass (also attached as a file).
 */
async function deliver({ to, subject, html, base, id, card }) {
  const files = card ? [{ filename: 'Workshop-pass-' + id + '.jpg', content: card }] : [];
  if (MAIL_PROVIDER === 'gmail-script') {
    const res = await fetch(GSCRIPT_URL, {
      method: 'POST', redirect: 'follow',
      headers: { 'content-type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        secret: ENV.GMAIL_SCRIPT_SECRET, to, subject, name: MAIL_NAME, replyTo: CONFIG.CONTACT_EMAIL,
        html: html.split('{{LOGO}}').join('cid:logo').split('{{CARD}}').join('cid:card'),
        inline: [{ cid: 'logo', name: 'logo.png', type: 'image/png', data: LOGO_B64 }]
          .concat(card ? [{ cid: 'card', name: files[0].filename, type: 'image/jpeg', data: card.toString('base64') }] : []),
        attachments: files.map(f => ({ name: f.filename, type: 'image/jpeg', data: f.content.toString('base64') }))
      })
    });
    const txt = await res.text();
    let out = null; try { out = JSON.parse(txt); } catch (e) { /* not JSON: probably a Google sign-in or error page */ }
    if (!out || !out.ok) throw new Error('gmail-script: ' + (out ? out.error : res.status + ' ' + txt.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200)));
    return;
  }
  if (MAIL_PROVIDER === 'smtp') {
    await smtp.sendMail({
      from: { name: MAIL_NAME, address: MAIL_FROM }, replyTo: CONFIG.CONTACT_EMAIL, to, subject,
      html: html.split('{{LOGO}}').join('cid:logo').split('{{CARD}}').join('cid:card'),
      attachments: [LOGO_ATTACHMENT].concat(card ? [{ filename: files[0].filename, content: card, cid: 'card' }] : [])
    });
    return;
  }
  html = html.split('{{LOGO}}').join(base + '/logo-email.png').split('{{CARD}}').join(cardUrl(base, id));
  let res;
  if (MAIL_PROVIDER === 'brevo') {
    res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': ENV.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { name: MAIL_NAME, email: MAIL_FROM }, to: [{ email: to }], replyTo: { email: CONFIG.CONTACT_EMAIL },
        subject, htmlContent: html,
        attachment: files.length ? files.map(f => ({ name: f.filename, content: f.content.toString('base64') })) : undefined
      })
    });
  } else {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + ENV.RESEND_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: `${MAIL_NAME} <${MAIL_FROM}>`, to: [to], reply_to: CONFIG.CONTACT_EMAIL, subject, html,
        attachments: files.length ? files.map(f => ({ filename: f.filename, content: f.content.toString('base64') })) : undefined
      })
    });
  }
  if (!res.ok) throw new Error(MAIL_PROVIDER + ' ' + res.status + ': ' + (await res.text()).slice(0, 300));
}

let PUBLIC_URL = (ENV.PUBLIC_URL || '').replace(/\/+$/, '');
const baseUrl = req => PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
const checkinUrl = (base, id) => `${base}/?page=checkin&id=${encodeURIComponent(id)}`;
const cardUrl = (base, id) => `${base}/card/${encodeURIComponent(id)}.jpg`;
const ticketUrl = (base, id) => `${base}/?page=ticket&id=${encodeURIComponent(id)}`;

const LOGO_B64 = fs.readFileSync(path.join(__dirname, 'public', 'logo-email.png')).toString('base64');
const LOGO_ATTACHMENT = { filename: 'luangme-logo.png', path: path.join(__dirname, 'public', 'logo-email.png'), cid: 'logo' };
function emailShell(titleKh, titleEn, inner) {
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#F4F7FB">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F7FB;padding:24px 12px">
  <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background:#ffffff;border:1px solid #E1E8F2;border-radius:14px;overflow:hidden;font-family:Arial,'Kantumruy Pro',sans-serif;color:#0F2340;line-height:1.6">
      <tr><td style="padding:14px 26px;border-bottom:1px solid #E1E8F2">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td style="padding-right:12px"><img src="{{LOGO}}" width="50" height="80" alt="Luang Mè Hospital" style="display:block"></td>
          <td style="font-size:15px;line-height:1.4"><b style="color:#0B4A9E">មន្ទីរពេទ្យ ហ្លួង ម៉ែ</b><br><span style="color:#5A6B82;font-size:13px">Luang Mè Hospital</span></td>
        </tr></table>
      </td></tr>
      <tr><td style="background:#0B4A9E;background-image:linear-gradient(135deg,#0A3F88,#1667D0);padding:20px 26px;color:#ffffff">
        <div style="font-size:21px;font-weight:bold">${titleKh}</div>
        <div style="font-size:16px;opacity:.92">${titleEn}</div>
      </td></tr>
      <tr><td style="padding:24px 26px;font-size:15px">${inner}</td></tr>
      <tr><td style="background:#EEF4FC;padding:16px 26px;font-size:13px;color:#5A6B82;border-top:1px solid #E1E8F2">
        ☎ ${CONFIG.CONTACT_PHONE} &nbsp;·&nbsp; ✉ ${CONFIG.CONTACT_EMAIL} &nbsp;·&nbsp;
        <a href="${CONFIG.FACEBOOK_URL}" style="color:#0B4A9E;text-decoration:none">Facebook: Luang Mè Hospital</a>
      </td></tr>
    </table>
  </td></tr></table></body></html>`;
}
const eventBlock = () => `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EEF4FC;border:1px solid #D9E7F8;border-radius:10px;margin:14px 0">
    <tr><td style="padding:14px 16px;font-size:14px">
      <b style="color:#0B4A9E">${esc(CONFIG.EVENT_KH)}</b><br><i style="color:#5A6B82">${esc(CONFIG.EVENT_EN)}</i><br><br>
      📅 <b>២២-២៣ មករា ២០២៧ / 22–23 January 2027</b><br>
      📍 ${esc(CONFIG.VENUE_KH)} / ${esc(CONFIG.VENUE_EN)}
    </td></tr>
  </table>`;
const btn = (href, label) => `<a href="${href}" style="display:inline-block;background:#0B4A9E;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:10px">${label}</a>`;

async function sendPendingEmail(r, base) {
  if (!mailer || !SEND_RECEIVED) return false;
  const html = emailShell('បានទទួលការចុះឈ្មោះ', 'Registration received', `
    <p>ជម្រាបសួរ / Dear <b>${esc(r.name_kh)} (${esc(r.name_latin)})</b>,</p>
    <p>យើងបានទទួលការចុះឈ្មោះរបស់លោកអ្នក ហើយកំពុងពិនិត្យ។ នៅពេលត្រូវបានអនុម័ត លោកអ្នកនឹងទទួលបាន QR កូដតាមអ៊ីមែល ដើម្បីចុះវត្តមាន។<br>
       <span style="color:#5A6B82">We have received your registration and it is being reviewed. Once approved, you will receive your QR code by email for check-in.</span></p>
    ${eventBlock()}
    <p style="margin:0 0 4px;color:#5A6B82;font-size:13px">លេខចុះឈ្មោះ / Registration number</p>
    <p style="margin:0 0 16px;font-size:22px;font-weight:bold;letter-spacing:2px;color:#0B4A9E">${r.id}</p>
    <p>${btn(ticketUrl(base, r.id), 'ពិនិត្យស្ថានភាព / Check my status')}</p>
    <p style="color:#5A6B82;font-size:14px">☎️ ក្រុមការងារមន្ទីរពេទ្យ នឹងធ្វើការជូនដំណឹងពីការចូលរួមទៅលោកអ្នកវិញ បន្ទាប់ពីបានពិនិត្យលើការចុះឈ្មោះរួច។ / Our team will notify you of participation via email after reviewing the registration.</p>`);
  await deliver({ to: r.email, subject: `Registration received / បានទទួលការចុះឈ្មោះ – ${r.id}`, html, base, id: r.id });
  return true;
}

// Approval emails go out one at a time in the background so bulk approval returns at once.
const mailQueue = [];
let mailBusy = false;
function queueTicket(id, base) {
  mailQueue.push({ id, base });
  if (!mailBusy) drainMail();
}
async function drainMail() {
  mailBusy = true;
  while (mailQueue.length) {
    const { id, base } = mailQueue.shift();
    const r = getRow(id);
    if (!r || r.status !== 'approved') continue;
    try { await sendTicket(r, base); } catch (e) {
      console.error('mail', id, e.message);
      db.prepare('UPDATE registrations SET email_sent=? WHERE id=?').run(('FAILED: ' + e.message).slice(0, 300), id);
    }
    await new Promise(res => setTimeout(res, 1500)); // stay well under provider rate limits
  }
  mailBusy = false;
}

async function sendTicket(r, base) {
  if (!mailer || r.status !== 'approved') return false;
  const card = await cardFor(r, checkinUrl(base, r.id));
  const agenda = CONFIG.AGENDA_URL ? `<p>Agenda: <a href="${esc(CONFIG.AGENDA_URL)}">${esc(CONFIG.AGENDA_URL)}</a></p>` : '';
  const html = emailShell('ការចុះឈ្មោះត្រូវបានអនុម័ត ✓', 'Registration approved', `
    <p>ជម្រាបសួរ / Dear <b>${esc(r.name_kh)} (${esc(r.name_latin)})</b>,</p>
    <p>ការចុះឈ្មោះរបស់លោកអ្នកត្រូវបានអនុម័ត។ សូមបង្ហាញប័ណ្ណ QR ខាងក្រោម (ឬឯកសារភ្ជាប់) នៅតុចុះឈ្មោះ ពេលមកដល់ ទាំងថ្ងៃទី២២ និងថ្ងៃទី២៣។<br>
       <span style="color:#5A6B82">Your registration is approved. Please show the pass below (also attached) at the registration desk when you arrive, on <b>both days</b>.</span></p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:10px 0 4px">
      <img src="{{CARD}}" width="320" height="462" alt="Workshop pass ${r.id}" style="display:block;border-radius:10px;max-width:100%;height:auto">
      <div style="font-size:20px;font-weight:bold;letter-spacing:3px;color:#0B4A9E;margin-top:8px">${r.id}</div>
    </td></tr></table>
    ${eventBlock()}
    <p style="text-align:center">${btn(ticketUrl(base, r.id), 'បើកសំបុត្រ / Open my pass')}</p>${agenda}`);
  await deliver({ to: r.email, subject: `Your workshop pass (QR) / ប័ណ្ណចូលរួម QR – ${r.id}`, html, base, id: r.id, card });
  db.prepare('UPDATE registrations SET email_sent=? WHERE id=?').run(now(), r.id);
  return true;
}

// ------------------------------------------------------------- API functions
// Each takes (args, req). Args come from the page as an array.
const API = {};

// Simple per-IP limit on registrations (60 per 10 minutes, generous for shared Wi-Fi).
const hits = new Map();
function rateLimit(ip) {
  const t = Date.now(), list = (hits.get(ip) || []).filter(x => t - x < 600000);
  if (list.length >= 60) throw new UserError('Too many requests, please wait a few minutes.');
  list.push(t); hits.set(ip, list);
}

API.register = async ([form], req) => {
  form = form || {};
  if (!isRegOpen()) throw new UserError('Registration is closed / ការចុះឈ្មោះត្រូវបានបិទ');
  if (form.website) throw new UserError('Rejected');
  rateLimit(req.ip);

  const f = {
    email: normEmail(form.email).slice(0, 150), nameKh: clean(form.nameKh, 120),
    nameLatin: clean(form.nameLatin, 120).toUpperCase(), gender: clean(form.gender, 2),
    dob: clean(form.dob, 10), phone: clean(form.phone, 30), position: clean(form.position, 20)
  };
  const errs = [];
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) errs.push('email');
  if (!f.nameKh) errs.push('nameKh');
  if (!f.nameLatin) errs.push('nameLatin');
  if (!['M', 'F'].includes(f.gender)) errs.push('gender');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.dob)) errs.push('dob');
  if (normPhone(f.phone).length < 8) errs.push('phone');
  if (!POSITION_LABEL[f.position]) errs.push('position');

  const x = { university: '', year: '', specialty: '', workplace: '', sector: '', role: '', position_other: '', license: '' };
  if (f.position === 'student' || f.position === 'resident') {
    const list = f.position === 'student' ? STUDENT_UNIS : RESIDENT_UNIS;
    const u = clean(form.university, 20);
    if (!list.includes(u)) errs.push('university');
    x.university = u === 'other' ? clean(form.universityOther, 150) : u;
    if (u === 'other' && !x.university) errs.push('universityOther');
    x.year = clean(form.year, 2);
    if (!(f.position === 'student' ? ['5', '6', '7', '8'] : ['1', '2', '3', '4']).includes(x.year)) errs.push('year');
    if (f.position === 'resident') {
      x.specialty = clean(form.specialty, 150);
      if (!x.specialty) errs.push('specialty');
    }
  } else if (['professor', 'specialist', 'doctor', 'other'].includes(f.position)) {
    x.workplace = clean(form.workplace, 150);
    const s = clean(form.sector, 10);
    x.role = clean(form.role, 150);
    if (!x.workplace) errs.push('workplace');
    if (!['Public', 'Private'].includes(s)) errs.push('sector');
    x.sector = s === 'Public' ? 'Public / រដ្ឋ' : s === 'Private' ? 'Private / ឯកជន' : '';
    if (!x.role) errs.push('role');
    if (f.position === 'other') {
      x.position_other = clean(form.positionOther, 150);
      if (!x.position_other) errs.push('positionOther');
    }
  }
  // Medical license: asked right after the position; required for everyone.
  x.license = clean(form.license, 60);
  if (!x.license) errs.push('license');
  if (errs.length) return { ok: false, fields: errs };

  const base = baseUrl(req);
  const phoneN = normPhone(f.phone);
  const existing = db.prepare('SELECT * FROM registrations WHERE email=? OR phone_norm=?').get(f.email, phoneN);
  if (existing) {
    if (existing.status === 'approved') sendTicket(existing, base).catch(e => console.error('mail', e.message));
    return { ok: true, duplicate: true, status: existing.status, emailOn: !!mailer };
  }
  const id = newId();
  db.prepare(`INSERT INTO registrations
    (id, created_at, email, name_kh, name_latin, gender, dob, phone, phone_norm, position,
     university, year, specialty, workplace, sector, role, position_other, license)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, now(), f.email, f.nameKh, f.nameLatin, f.gender === 'M' ? 'Male / ប្រុស' : 'Female / ស្រី', f.dob, f.phone, phoneN,
    POSITION_LABEL[f.position], x.university, x.year, x.specialty, x.workplace, x.sector, x.role, x.position_other, x.license);

  let emailSent = false;
  try { emailSent = await sendPendingEmail(getRow(id), base); } catch (e) { console.error('mail', e.message); }
  return { ok: true, id, status: 'pending', emailSent };
};

API.getTicket = ([id]) => {
  const r = getRow(id);
  return r ? { id: r.id, nameKh: r.name_kh, nameLatin: r.name_latin, position: r.position, status: r.status } : null;
};

API.login = ([username, password], req) => {
  if (!AUTH_OK) throw new UserError('No staff accounts yet. Add ADMIN_USERNAME and ADMIN_PASSWORD in Railway → Variables.');
  const ip = req.ip || '', f = FAILS.get(ip), now = Date.now();
  if (f && f.n >= 10 && now - f.t < 15 * 60e3) throw new UserError('Too many tries. Wait 15 minutes. / ព្យាយាមច្រើនដងពេក សូមរង់ចាំ ១៥ នាទី');
  const user = String(username || '').trim().toLowerCase(), a = ACCOUNTS[user];
  if (!a || !safeEq(a.pass, String(password || ''))) {
    FAILS.set(ip, { n: (f && now - f.t < 15 * 60e3 ? f.n : 0) + 1, t: now });
    throw new UserError('Wrong username or password / ឈ្មោះអ្នកប្រើ ឬពាក្យសម្ងាត់មិនត្រឹមត្រូវ');
  }
  FAILS.delete(ip);
  return { token: makeToken(user, a.role), user, role: a.role };
};

API.staffLogin = ([pin]) => {
  const who = checkPin(pin);
  const t = today();
  return { ok: true, user: who.u, role: who.r, today: t, suggestedDay: t === CONFIG.DAY2 ? 2 : 1, eventDays: [CONFIG.DAY1, CONFIG.DAY2] };
};

API.lookup = ([pin, id]) => { checkPin(pin); const r = getRow(id); return r ? summary(r) : null; };

/** mode: 'in' (default) or 'out'. Check-out needs a check-in on the same day first. */
API.checkIn = ([pin, id, day, staff, mode]) => {
  checkPin(pin);
  const d = Number(day) === 2 ? 2 : 1;
  const out = mode === 'out';
  const col = `d${d}_${out ? 'out' : 'in'}`;
  const r = getRow(id);
  if (!r) return { ok: false, reason: 'notfound' };
  if (r.status !== 'approved') return { ok: false, reason: r.status, person: summary(r) };
  if (out && !r[`d${d}_in`]) return { ok: false, reason: 'notin', person: summary(r) };
  if (r[col]) return { ok: true, already: true, at: r[col], person: summary(r) };
  const at = now();
  db.prepare(`UPDATE registrations SET ${col}=?, ${col}_by=? WHERE id=?`).run(at, clean(staff, 60) || 'staff', r.id);
  const updated = getRow(r.id);
  return { ok: true, already: false, at, person: summary(updated) };
};

API.undoCheckIn = ([pin, id, day, mode]) => {
  checkPin(pin);
  const d = Number(day) === 2 ? 2 : 1;
  const col = `d${d}_${mode === 'out' ? 'out' : 'in'}`;
  return db.prepare(`UPDATE registrations SET ${col}='', ${col}_by='' WHERE id=?`).run(extractId(id)).changes > 0;
};

API.search = ([pin, q]) => {
  checkPin(pin);
  q = String(q || '').trim();
  if (q.length < 2) return [];
  const like = '%' + q.replace(/[%_]/g, '') + '%';
  const qPhone = normPhone(q);
  const rows = db.prepare(`SELECT * FROM registrations
    WHERE id LIKE ? OR name_kh LIKE ? OR name_latin LIKE ? OR email LIKE ? ${qPhone.length >= 4 ? 'OR phone_norm LIKE ?' : ''}
    ORDER BY name_latin LIMIT 30`)
    .all(...[like, like, like, like].concat(qPhone.length >= 4 ? ['%' + qPhone + '%'] : []));
  return rows.map(summary);
};

API.counts = ([pin]) => {
  checkPin(pin);
  return db.prepare(`SELECT COUNT(*) total,
    SUM(d1_in<>'') day1, SUM(d2_in<>'') day2, SUM(d1_in<>'' AND d2_in<>'') both,
    SUM(d1_out<>'') day1out, SUM(d2_out<>'') day2out,
    SUM(status='approved') approved, SUM(status='pending') pending FROM registrations`).get();
};

API.adminData = ([pin]) => {
  checkPin(pin, 'admin');
  const rows = db.prepare('SELECT * FROM registrations ORDER BY created_at DESC').all();
  return {
    headers: EXPORT_COLS.map(c => c[0]),
    rows: rows.map(r => EXPORT_COLS.map(c => r[c[1]] ?? '')),
    regOpen: isRegOpen(),
    dataAtRisk: DATA_AT_RISK && !(backupState.lastOk && !backupState.lastError),
    backup: { on: backupState.enabled, ok: backupState.lastOk, error: backupState.lastError, url: backupState.url, rows: backupState.rows },
    emailOn: !!mailer,
    emailMode: mailer ? MAIL_PROVIDER + ' (from ' + MAIL_FROM + ')' : '',
    emailWarn: MAIL_WARN,
    today: today()
  };
};

API.setRegOpen = ([pin, open]) => {
  checkPin(pin, 'admin');
  db.prepare("UPDATE settings SET value=? WHERE key='reg_open'").run(open ? 'true' : 'false');
  return !!open;
};

API.resendTicket = async ([pin, id], req) => {
  checkPin(pin, 'admin');
  const r = getRow(id);
  if (!r) throw new UserError('Not found');
  if (!mailer) throw new UserError('Email is not configured');
  if (r.status !== 'approved') throw new UserError('Approve this person first');
  try { return await sendTicket(r, baseUrl(req)); } catch (e) {
    console.error('mail', e.message);
    db.prepare('UPDATE registrations SET email_sent=? WHERE id=?').run(('FAILED: ' + e.message).slice(0, 300), r.id);
    throw new UserError('Email failed / ផ្ញើអ៊ីមែលមិនបាន: ' + e.message);
  }
};

/** status: 'approved' | 'rejected' | 'pending'. ids: one ID or a list. No email is sent here: use sendCards. */
API.setStatus = ([pin, ids, status, staff], req) => {
  checkPin(pin);
  if (!STATUS_LABEL[status]) throw new UserError('Bad status');
  ids = (Array.isArray(ids) ? ids : [ids]).map(extractId).slice(0, 1000);
  const base = baseUrl(req);
  const upd = db.prepare('UPDATE registrations SET status=?, decided_at=?, decided_by=? WHERE id=? AND status<>?');
  const at = now(), by = clean(staff, 60) || 'admin';
  const changed = [];
  db.transaction(() => { for (const id of ids) if (upd.run(status, at, by, id, status).changes) changed.push(id); })();
  return { changed: changed.length };
};

/** Sends a test email with a sample pass, so admins can check the email setup. */
API.testEmail = async ([pin, to], req) => {
  checkPin(pin, 'admin');
  to = normEmail(to);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new UserError('Type a valid email address');
  if (!mailer) throw new UserError('Email is OFF on the server. ' + (MAIL_WARN || 'Set GMAIL_SCRIPT_URL and GMAIL_SCRIPT_SECRET in Railway, then Deploy.'));
  const base = baseUrl(req);
  const sample = { id: 'LM27-TEST00', name_kh: 'ឈ្មោះ សាកល្បង', name_latin: 'TEST NAME' };
  const card = await cardFor(sample, checkinUrl(base, sample.id));
  try {
    await deliver({ to, subject: 'Test email / អ៊ីមែលសាកល្បង – workshop pass', base, id: sample.id, card,
      html: emailShell('អ៊ីមែលសាកល្បង', 'Test email', `<p>If you can see this email and the pass below, approval emails work. ✓</p>
        <p style="text-align:center"><img src="{{CARD}}" width="320" height="462" alt="Sample pass" style="display:block;margin:0 auto;border-radius:10px;max-width:100%;height:auto"></p>`) });
  } catch (e) { throw new UserError('Email failed: ' + e.message); }
  return { ok: true, mode: MAIL_PROVIDER };
};

/** Email the QR card now to the given approved people (sent one by one in the background). */
API.sendCards = ([pin, ids], req) => {
  checkPin(pin, 'admin');
  if (!mailer) throw new UserError('Email is OFF on the server. ' + (MAIL_WARN || 'Set GMAIL_SCRIPT_URL and GMAIL_SCRIPT_SECRET in Railway, then Deploy.'));
  ids = (Array.isArray(ids) ? ids : [ids]).map(extractId).slice(0, 1000);
  const base = baseUrl(req), mark = db.prepare("UPDATE registrations SET email_sent='QUEUED' WHERE id=?");
  let queued = 0, skipped = 0;
  for (const id of ids) {
    const r = getRow(id);
    if (!r || r.status !== 'approved' || mailQueue.some(q => q.id === r.id)) { skipped++; continue; }
    mark.run(r.id); queueTicket(r.id, base); queued++;
  }
  return { queued, skipped };
};

API.deleteRegistration = ([pin, id]) => {
  checkPin(pin, 'admin');
  return db.prepare('DELETE FROM registrations WHERE id=?').run(extractId(id)).changes > 0;
};

// ------------------------------------------------------------- tiny template engine
// Supports <?= expr ?> (escaped; JSON inside <script>), <?!= expr ?> (raw) and <? code ?>.
const tplCache = {};
function compile(name) {
  if (tplCache[name] && ENV.NODE_ENV === 'production') return tplCache[name];
  let src = fs.readFileSync(path.join(__dirname, 'views', name + '.html'), 'utf8');
  let code = 'let __o="";', i = 0, m;
  const re = /<\?(=|!=)?([\s\S]*?)\?>/g;
  while ((m = re.exec(src))) {
    code += '__o+=' + JSON.stringify(src.slice(i, m.index)) + ';';
    const expr = m[2].trim().replace(/;+$/, '');
    const before = src.slice(0, m.index);
    const inScript = before.lastIndexOf('<script') > before.lastIndexOf('</script');
    if (m[1] === '=') code += inScript ? `__o+=JSON.stringify(${expr}).replace(/</g,"\\\\u003c");` : `__o+=__esc(${expr});`;
    else if (m[1] === '!=') code += `__o+=(${expr});`;
    else code += m[2];
    i = re.lastIndex;
  }
  code += '__o+=' + JSON.stringify(src.slice(i)) + ';return __o;';
  const fn = new Function('appUrl', 'cfg', 'params', 'regOpen', 'include', '__esc', code);
  tplCache[name] = fn;
  return fn;
}
const include = n => fs.readFileSync(path.join(__dirname, 'views', n + '.html'), 'utf8');

// ------------------------------------------------------------- web server
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '50kb' }));
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  next();
});
app.use('/vendor/qrcode.js', (req, res) => res.sendFile(require.resolve('qrcode-generator/qrcode.js')));
app.use('/vendor/html5-qrcode.min.js', (req, res) => res.sendFile(require.resolve('html5-qrcode/html5-qrcode.min.js')));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '7d', index: false }));
app.get('/rpc.js', (req, res) => res.sendFile(path.join(__dirname, 'views', 'rpc.js')));

app.post('/api/:fn', async (req, res) => {
  const fn = API[req.params.fn];
  if (!fn || !Object.prototype.hasOwnProperty.call(API, req.params.fn)) return res.status(404).json({ error: 'Unknown' });
  try {
    const args = Array.isArray(req.body.args) ? req.body.args : [];
    res.json({ result: (await fn(args, req)) ?? null });
  } catch (e) {
    if (!(e instanceof UserError)) console.error(e);
    res.status(e instanceof UserError ? 400 : 500).json({ error: e instanceof UserError ? e.message : 'Server error' });
  }
});

app.get('/api/export.csv', (req, res) => {
  try { checkPin(req.query.pin || req.get('x-pin'), 'admin'); } catch (e) { return res.status(403).send(e.message); }
  const cell = v => { v = String(v ?? ''); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const rows = db.prepare('SELECT * FROM registrations ORDER BY created_at').all();
  const lines = [EXPORT_COLS.map(c => cell(c[0])).join(',')]
    .concat(rows.map(r => EXPORT_COLS.map(c => cell(r[c[1]])).join(',')));
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="workshop2027_${today()}.csv"`);
  res.send('﻿' + lines.join('\r\n'));
});

app.get('/', (req, res) => {
  const pages = { register: 'Register', ticket: 'Ticket', checkin: 'Checkin', admin: 'Admin' };
  const file = pages[req.query.page] || 'Register';
  const params = {};
  for (const [k, v] of Object.entries(req.query)) if (typeof v === 'string') params[k] = v.slice(0, 200);
  const html = compile(file)(baseUrl(req) + '/', CONFIG, params, isRegOpen(), include, esc);
  res.set('Cache-Control', 'no-store');
  if (file === 'Checkin' || file === 'Admin') res.set('X-Robots-Tag', 'noindex');
  res.type('html').send(html);
});

// Participant pass (card design + QR + name). Used on the pass page and in emails. Approved only.
app.get('/card/:id.jpg', async (req, res) => {
  const r = getRow(req.params.id);
  if (!r || r.status !== 'approved') return res.status(404).send('Not found');
  try {
    const buf = await cardFor(r, checkinUrl(baseUrl(req), r.id));
    res.set('Cache-Control', 'private, no-cache');
    if (req.query.download) res.attachment('Workshop-pass-' + r.id + '.jpg');
    res.type('jpeg').send(buf);
  } catch (e) {
    console.error('card', e);
    res.status(500).send('Could not make the pass');
  }
});

app.get('/healthz', (req, res) => res.send('ok'));

if (require.main === module) {
  // Restore from the Google Sheet backup (if the database is empty) before taking registrations.
  const bk = GSCRIPT_URL && ENV.GMAIL_SCRIPT_SECRET && ENV.BACKUP !== 'off'
    ? startBackup({ db, url: GSCRIPT_URL, secret: ENV.GMAIL_SCRIPT_SECRET }) : { ready: Promise.resolve() };
  Promise.race([bk.ready, new Promise(r => setTimeout(r, 25000))]).then(() =>
    app.listen(PORT, () => console.log(`Workshop registration running on http://localhost:${PORT}`)));
}
module.exports = { app, db };
