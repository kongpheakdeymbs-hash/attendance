/**
 * Luang Mè Hospital workshop: sends the QR pass emails from this Gmail account,
 * and keeps a backup of all registrations in a Google Sheet (so updates on Railway never lose data).
 *
 * Setup (once):
 *  1. Sign in as luangme.hospital@gmail.com, open https://script.google.com and click "New project".
 *  2. Delete everything in Code.gs, paste this whole file, and change SECRET below to your own secret word.
 *  3. Click Deploy > New deployment > type "Web app". Execute as: Me. Who has access: Anyone. Deploy.
 *  4. Allow the permissions Google asks for, then copy the Web app URL.
 *  5. In Railway > Variables, set GMAIL_SCRIPT_URL to that URL and GMAIL_SCRIPT_SECRET to the same secret word.
 *
 * Gmail lets a free account send to about 100 people a day this way.
 *
 * After changing this code: run "setupBackup" once (allow the new permission), then
 * Deploy > Manage deployments > pencil (Edit) > Version: New version > Deploy. The URL stays the same.
 */
const SECRET = 'CHANGE-ME';

function doPost(e) {
  try {
    const p = JSON.parse(e.postData.contents);
    if (SECRET === 'CHANGE-ME' || p.secret !== SECRET) return reply({ ok: false, error: 'wrong secret' });
    if (p.action === 'backup') return reply(saveBackup(p));
    if (p.action === 'restore') return reply(readBackup());
    if (!p.to || !p.subject || !p.html) return reply({ ok: false, error: 'missing to/subject/html' });

    const blob = f => Utilities.newBlob(Utilities.base64Decode(f.data), f.type, f.name);
    const inlineImages = {};
    (p.inline || []).forEach(f => { inlineImages[f.cid] = blob(f); });

    MailApp.sendEmail(p.to, p.subject, 'Please open this email in an app that shows HTML.', {
      htmlBody: p.html,
      inlineImages: inlineImages,
      attachments: (p.attachments || []).map(blob),
      name: p.name || 'Luang Mè Hospital',
      replyTo: p.replyTo || undefined
    });
    return reply({ ok: true, remaining: MailApp.getRemainingDailyQuota() });
  } catch (err) {
    return reply({ ok: false, error: String(err && err.message || err) });
  }
}

// ----------------------------------------------------------------- backup sheet
function backupBook() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('BACKUP_ID');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) { /* deleted: make a new one */ } }
  const ss = SpreadsheetApp.create('Workshop registrations - automatic backup (do not edit)');
  ss.getSheets()[0].setName('Registrations');
  ss.insertSheet('Settings');
  props.setProperty('BACKUP_ID', ss.getId());
  return ss;
}

function writeTable(sh, columns, rows) {
  sh.clearContents();
  const data = [columns].concat(rows.map(r => columns.map((c, i) => r[i] == null ? '' : String(r[i]))));
  const range = sh.getRange(1, 1, data.length, columns.length);
  range.setNumberFormat('@'); // keep phone numbers and dates exactly as text
  range.setValues(data);
}

function saveBackup(p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = backupBook();
    const sh = ss.getSheetByName('Registrations') || ss.insertSheet('Registrations');
    const before = Math.max(0, sh.getLastRow() - 1);
    if (!p.rows.length && before > 0 && !p.force) return { ok: false, error: 'refused to replace ' + before + ' saved rows with an empty list' };
    writeTable(sh, p.columns, p.rows);
    const st = ss.getSheetByName('Settings') || ss.insertSheet('Settings');
    writeTable(st, ['key', 'value'], Object.keys(p.settings || {}).map(k => [k, p.settings[k]]).concat([['saved_at', new Date().toISOString()]]));
    return { ok: true, rows: p.rows.length, url: ss.getUrl() };
  } finally { lock.releaseLock(); }
}

function readBackup() {
  const ss = backupBook();
  const sh = ss.getSheetByName('Registrations');
  const values = sh && sh.getLastRow() > 0 ? sh.getDataRange().getDisplayValues() : [];
  const st = ss.getSheetByName('Settings');
  const settings = {};
  if (st && st.getLastRow() > 1) st.getRange(2, 1, st.getLastRow() - 1, 2).getDisplayValues().forEach(r => { settings[r[0]] = r[1]; });
  return { ok: true, columns: values[0] || [], rows: values.slice(1), settings: settings, url: ss.getUrl() };
}

// Run this once from the editor after pasting the new code, to allow the Google Sheets permission.
function setupBackup() {
  Logger.log('Backup sheet: ' + backupBook().getUrl());
}

// Opening the URL in a browser shows this, so you can check the deployment works.
function doGet() {
  return reply({ ok: true, service: 'workshop mail sender', remainingToday: MailApp.getRemainingDailyQuota() });
}

// Run this once from the editor (select "testSend", click Run) to grant permission and send yourself a test email.
function testSend() {
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'Test from workshop mail sender', 'It works.');
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
