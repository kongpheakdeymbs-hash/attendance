/**
 * Keeps a copy of the whole database in a Google Sheet, through the same Google Apps Script
 * that sends the emails (apps-script/GmailSender.gs). On start, if the database is empty
 * (for example after a Railway redeploy without a volume), everything is restored from the sheet.
 */
const state = { enabled: false, restored: false, lastOk: '', lastError: '', url: '', rows: 0 };

function startBackup({ db, url, secret, log = console }) {
  state.ready = Promise.resolve();
  if (!url || !secret) return state;
  state.enabled = true;
  const call = async body => {
    const res = await fetch(url, {
      method: 'POST', redirect: 'follow', headers: { 'content-type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ secret }, body))
    });
    const txt = await res.text();
    let out = null; try { out = JSON.parse(txt); } catch (e) { /* HTML error page */ }
    if (!out) throw new Error('Google script replied ' + res.status + ' (not JSON)');
    if (!out.ok) throw new Error(/missing to/.test(out.error || '')
      ? 'the Google script is the old version: paste the new GmailSender.gs, run setupBackup, and deploy a new version'
      : out.error || 'failed');
    if (out.url) state.url = out.url;
    return out;
  };
  const columns = () => db.prepare('PRAGMA table_info(registrations)').all().map(c => c.name);
  const changes = () => db.prepare('SELECT total_changes() n').get().n;

  async function restore() {
    const out = await call({ action: 'restore' });
    if (!Array.isArray(out.rows)) throw new Error('This Google script has no backup yet: paste the new GmailSender.gs and deploy a new version');
    const have = new Set(columns());
    const cols = (out.columns || []).filter(c => have.has(c));
    let added = 0;
    if (cols.length && out.rows.length) {
      const pos = cols.map(c => out.columns.indexOf(c));
      const ins = db.prepare(`INSERT OR IGNORE INTO registrations (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
      db.transaction(() => { for (const r of out.rows) if (r[out.columns.indexOf('id')]) added += ins.run(pos.map(i => r[i] ?? '')).changes; })();
    }
    for (const [k, v] of Object.entries(out.settings || {})) {
      if (k !== 'saved_at') db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(k, String(v));
    }
    state.restored = true;
    log.log(`Backup: restore check done, ${added} registration(s) restored from Google Sheet`);
  }

  let saved = -1, busy = false;
  async function save(force) {
    if (busy || !state.restored) return;
    const n = changes();
    if (!force && n === saved) return;
    busy = true;
    try {
      const cols = columns();
      const rows = db.prepare(`SELECT ${cols.join(',')} FROM registrations ORDER BY created_at`).raw().all();
      const settings = Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map(r => [r.key, r.value]));
      const out = await call({ action: 'backup', columns: cols, rows, settings });
      saved = n; state.rows = out.rows; state.lastOk = new Date().toISOString(); state.lastError = '';
    } catch (e) {
      state.lastError = e.message;
      log.error('Backup failed:', e.message);
    } finally { busy = false; }
  }

  // Restore first (retry until it works), then save every few seconds when something changed.
  let firstTry; state.ready = new Promise(r => { firstTry = r; });
  (async function loop() {
    while (!state.restored) {
      try { await restore(); firstTry(); } catch (e) {
        firstTry();
        state.lastError = 'restore: ' + e.message;
        log.error('Backup restore failed (will retry):', e.message);
        await new Promise(r => setTimeout(r, 30000));
      }
    }
    await save(true);
    setInterval(() => save(false), 5000).unref();
  })();
  return state;
}

module.exports = { startBackup, backupState: state };
