/**
 * Luang Mè Hospital workshop: sends the approval emails (with the QR pass) from this Gmail account.
 *
 * Setup (once):
 *  1. Sign in as luangme.hospital@gmail.com, open https://script.google.com and click "New project".
 *  2. Delete everything in Code.gs, paste this whole file, and change SECRET below to your own secret word.
 *  3. Click Deploy > New deployment > type "Web app". Execute as: Me. Who has access: Anyone. Deploy.
 *  4. Allow the permissions Google asks for, then copy the Web app URL.
 *  5. In Railway > Variables, set GMAIL_SCRIPT_URL to that URL and GMAIL_SCRIPT_SECRET to the same secret word.
 *
 * Gmail lets a free account send to about 100 people a day this way.
 */
const SECRET = 'CHANGE-ME';

function doPost(e) {
  try {
    const p = JSON.parse(e.postData.contents);
    if (SECRET === 'CHANGE-ME' || p.secret !== SECRET) return reply({ ok: false, error: 'wrong secret' });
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
