/**
 * Builds the participant pass: the event card design (assets/card.jpg)
 * with the check-in QR code in the middle and the name in the yellow frame.
 */
const path = require('path');
const sharp = require('sharp');
const QRCode = require('qrcode');

const CARD = path.join(__dirname, 'assets', 'card.jpg');           // 1063 x 1535
const FONT_KH = path.join(__dirname, 'assets', 'fonts', 'NotoSansKhmer-Bold.ttf');
const FONT_LA = path.join(__dirname, 'assets', 'fonts', 'NotoSans-Bold.ttf');
const W = 1063, INK = '#0b2f6b';
const PANEL = { w: 390, h: 430, top: 468 }, QR_SIZE = 330, NAME_MID = 1148;

const esc = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function text(t, fontfile, font, maxW, maxH) {
  if (!String(t || '').trim()) return null;
  let b = await sharp({ text: { text: `<span foreground="${INK}">${esc(t)}</span>`, fontfile, font, rgba: true, dpi: 72 } }).png().toBuffer();
  let m = await sharp(b).metadata();
  if (m.width > maxW || m.height > maxH) {
    b = await sharp(b).resize({ width: maxW, height: maxH, fit: 'inside' }).png().toBuffer();
    m = await sharp(b).metadata();
  }
  return { b, w: m.width, h: m.height };
}

/** r: { id, name_kh, name_latin }, qrText: what the QR encodes. Returns a JPEG Buffer. */
async function makeCard(r, qrText) {
  const panelLeft = Math.round((W - PANEL.w) / 2);
  const panel = Buffer.from(`<svg width="${PANEL.w}" height="${PANEL.h}" xmlns="http://www.w3.org/2000/svg"><rect x="3" y="3" width="${PANEL.w - 6}" height="${PANEL.h - 6}" rx="26" fill="#fff" stroke="#e0a21b" stroke-width="5"/></svg>`);
  const qr = await QRCode.toBuffer(qrText, { width: QR_SIZE, margin: 1, errorCorrectionLevel: 'M', color: { dark: INK, light: '#ffffff' } });
  const [id, kh, la] = await Promise.all([
    text(r.id, FONT_LA, 'Noto Sans Bold 30', 340, 50),
    text(r.name_kh, FONT_KH, 'Noto Sans Khmer Bold 46', 800, 70),
    text(r.name_latin, FONT_LA, 'Noto Sans Bold 38', 800, 52)
  ]);
  const layers = [
    { input: panel, left: panelLeft, top: PANEL.top },
    { input: qr, left: Math.round((W - QR_SIZE) / 2), top: PANEL.top + 22 }
  ];
  const center = (t, top) => t && layers.push({ input: t.b, left: Math.round((W - t.w) / 2), top: Math.round(top) });
  center(id, PANEL.top + 22 + QR_SIZE + 14);
  if (kh && la) { center(kh, NAME_MID - kh.h + 4); center(la, NAME_MID + 8); }
  else center(kh || la, NAME_MID - (kh || la).h / 2);
  return sharp(CARD).composite(layers).jpeg({ quality: 85, mozjpeg: true }).toBuffer();
}

// Small in-memory cache so repeated opens of the same pass are instant.
const cache = new Map();
async function cardFor(r, qrText) {
  const key = [r.id, r.name_kh, r.name_latin, qrText].join('|');
  if (cache.has(key)) return cache.get(key);
  const buf = await makeCard(r, qrText);
  cache.set(key, buf);
  if (cache.size > 40) cache.delete(cache.keys().next().value);
  return buf;
}

module.exports = { cardFor };
