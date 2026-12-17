// ConvertHive new tools — pure JS (pdf-lib only), fully offline, OTA-safe.
// PDF editor tools, everyday utilities, image preset data, profile/history
// export-import validation. No native modules, no network.
'use strict';

const { PDFDocument, StandardFonts, degrees, rgb } = require('pdf-lib');
const { sanitize } = require('./pdf');

/* ---------------- PDF editor tools ---------------- */

async function loadPdf(bytes) {
  return PDFDocument.load(bytes, { ignoreEncryption: true });
}

function pageIndexes(doc, pages) {
  const total = doc.getPageCount();
  if (!pages || pages === 'all') return doc.getPageIndices();
  const list = Array.isArray(pages) ? pages : [pages];
  const idx = list.map((p) => Number(p) - 1).filter((i) => i >= 0 && i < total);
  if (!idx.length) throw new Error(`Choose pages between 1 and ${total}.`);
  return [...new Set(idx)];
}

// Diagonal centred watermark on every (or chosen) page.
async function watermarkPdf(bytes, text, options = {}) {
  const label = sanitize(String(text || '').trim());
  if (!label) throw new Error('Enter watermark text first.');
  const doc = await loadPdf(bytes);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const opacity = options.opacity !== undefined ? options.opacity : 0.16;
  for (const i of pageIndexes(doc, options.pages)) {
    const page = doc.getPage(i);
    const { width, height } = page.getSize();
    const size = options.size || Math.max(28, Math.min(72, (width * 1.15) / Math.max(label.length * 0.62, 1)));
    const textWidth = font.widthOfTextAtSize(label, size);
    page.drawText(label, {
      x: width / 2 - textWidth / 2, y: height / 2 - size / 3,
      size, font, color: rgb(0.36, 0.24, 0.94), opacity, rotate: degrees(35),
    });
  }
  return doc.save();
}

// "Page 3 of 9" (or plain number) at bottom centre.
async function pageNumbersPdf(bytes, options = {}) {
  const doc = await loadPdf(bytes);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const total = doc.getPageCount();
  const start = options.startAt || 1;
  doc.getPages().forEach((page, i) => {
    const { width } = page.getSize();
    const label = options.format === 'plain' ? String(start + i) : `Page ${start + i} of ${start + total - 1}`;
    const size = 10;
    page.drawText(label, {
      x: width / 2 - font.widthOfTextAtSize(label, size) / 2, y: 28,
      size, font, color: rgb(0.35, 0.38, 0.45),
    });
  });
  return doc.save();
}

// Add a line of text at a chosen position on chosen page(s).
// position: 'top' | 'bottom' | 'center'
async function addTextPdf(bytes, text, options = {}) {
  const label = sanitize(String(text || '').trim());
  if (!label) throw new Error('Enter the text to add first.');
  const doc = await loadPdf(bytes);
  const font = await doc.embedFont(options.bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica);
  const size = options.size || 14;
  for (const i of pageIndexes(doc, options.pages || 'all')) {
    const page = doc.getPage(i);
    const { width, height } = page.getSize();
    const y = options.position === 'top' ? height - 48
      : options.position === 'center' ? height / 2 : 48;
    page.drawText(label, {
      x: Math.max(24, width / 2 - font.widthOfTextAtSize(label, size) / 2), y,
      size, font, color: rgb(0.07, 0.08, 0.11),
    });
  }
  return doc.save();
}

// order: 1-based page numbers in the desired order (may omit = delete).
async function reorderPages(bytes, order) {
  const src = await loadPdf(bytes);
  const total = src.getPageCount();
  const wanted = (Array.isArray(order) ? order : parsePageList(order))
    .map((p) => Number(p) - 1).filter((i) => i >= 0 && i < total);
  if (!wanted.length) throw new Error(`Enter page order between 1 and ${total}, e.g. 3,1,2`);
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, wanted);
  pages.forEach((p) => out.addPage(p));
  return out.save();
}

async function deletePages(bytes, pages) {
  const src = await loadPdf(bytes);
  const total = src.getPageCount();
  const drop = new Set(pageIndexes(src, pages));
  const keep = src.getPageIndices().filter((i) => !drop.has(i));
  if (!keep.length) throw new Error('You cannot delete every page.');
  const out = await PDFDocument.create();
  const copied = await out.copyPages(src, keep);
  copied.forEach((p) => out.addPage(p));
  return out.save();
}

// Rotate chosen pages (default all) by angle degrees (multiple of 90).
async function rotatePages(bytes, pages, angle = 90) {
  const doc = await loadPdf(bytes);
  for (const i of pageIndexes(doc, pages || 'all')) {
    const page = doc.getPage(i);
    const current = page.getRotation().angle || 0;
    page.setRotation(degrees(((current + angle) % 360 + 360) % 360));
  }
  return doc.save();
}

// Sign: typed signature (script-style oblique) and/or drawn strokes.
// strokes: array of polylines, each [{x,y},...] in 0..1 relative coords
// (x left->right, y top->bottom) mapped onto a signature box bottom-right.
async function signPdf(bytes, options = {}) {
  const name = sanitize(String(options.name || '').trim());
  const strokes = (options.strokes || []).filter((s) => s && s.length > 1);
  if (!name && !strokes.length) throw new Error('Type your name or draw your signature first.');
  const doc = await loadPdf(bytes);
  const page = doc.getPage(pageIndexes(doc, options.page || doc.getPageCount())[0]);
  const { width } = page.getSize();
  const boxW = Math.min(220, width - 96); const boxH = 64;
  const x0 = width - 48 - boxW; const y0 = 56;
  if (name) {
    const font = await doc.embedFont(StandardFonts.TimesRomanItalic);
    let size = 26;
    while (size > 12 && font.widthOfTextAtSize(name, size) > boxW) size -= 2;
    page.drawText(name, { x: x0 + 6, y: y0 + 30, size, font, color: rgb(0.1, 0.12, 0.35) });
  }
  for (const stroke of strokes) {
    for (let i = 1; i < stroke.length; i++) {
      page.drawLine({
        start: { x: x0 + stroke[i - 1].x * boxW, y: y0 + (1 - stroke[i - 1].y) * boxH },
        end: { x: x0 + stroke[i].x * boxW, y: y0 + (1 - stroke[i].y) * boxH },
        thickness: 1.8, color: rgb(0.1, 0.12, 0.35),
      });
    }
  }
  page.drawLine({
    start: { x: x0, y: y0 + 18 }, end: { x: x0 + boxW, y: y0 + 18 },
    thickness: 0.8, color: rgb(0.55, 0.58, 0.65),
  });
  const small = await doc.embedFont(StandardFonts.Helvetica);
  const caption = options.date ? `Signed ${options.date}` : 'Signature';
  page.drawText(sanitize(caption), { x: x0, y: y0 + 6, size: 8.5, font: small, color: rgb(0.4, 0.43, 0.5) });
  return doc.save();
}

// Interactive form (AcroForm) fields via pdf-lib.
async function getFormFields(bytes) {
  const doc = await loadPdf(bytes);
  let fields = [];
  try { fields = doc.getForm().getFields(); } catch (e) { return []; }
  return fields.map((f) => {
    let value = '';
    try { if (typeof f.getText === 'function') value = f.getText() || ''; } catch (e) {}
    let checked = null;
    try { if (typeof f.isChecked === 'function') checked = f.isChecked(); } catch (e) {}
    return { name: f.getName(), type: f.constructor.name.replace(/^PDF/, ''), value, checked };
  });
}

async function fillFormFields(bytes, values, options = {}) {
  const doc = await loadPdf(bytes);
  const form = doc.getForm();
  const fields = form.getFields();
  if (!fields.length) throw new Error('This PDF has no fillable form fields.');
  let filled = 0;
  for (const field of fields) {
    const v = values ? values[field.getName()] : undefined;
    if (v === undefined || v === '') continue;
    try {
      if (typeof field.setText === 'function') { field.setText(String(v)); filled++; }
      else if (typeof field.check === 'function' && typeof field.uncheck === 'function') {
        if (v === true || v === 'true' || v === 'yes') field.check(); else field.uncheck();
        filled++;
      } else if (typeof field.select === 'function') { field.select(String(v)); filled++; }
    } catch (e) { /* skip field that rejects the value */ }
  }
  if (!filled) throw new Error('Enter a value for at least one field.');
  if (options.flatten !== false) { try { form.flatten(); } catch (e) {} }
  return doc.save();
}

function parsePageList(text) {
  const out = [];
  for (const part of String(text || '').split(',')) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (!m) continue;
    const a = Number(m[1]); const b = m[2] ? Number(m[2]) : a;
    const step = a <= b ? 1 : -1;
    for (let p = a; step > 0 ? p <= b : p >= b; p += step) out.push(p);
  }
  return out;
}

/* ---------------- Image tools data / helpers ---------------- */

const IMAGE_PRESETS = [
  { id: 'passport', label: 'Passport photo', width: 413, height: 531, note: '35×45 mm @ 300 dpi' },
  { id: 'instagram-post', label: 'Instagram post', width: 1080, height: 1080, note: 'Square 1:1' },
  { id: 'instagram-story', label: 'Instagram story', width: 1080, height: 1920, note: '9:16 vertical' },
  { id: 'youtube-thumb', label: 'YouTube thumbnail', width: 1280, height: 720, note: '16:9' },
  { id: 'facebook-post', label: 'Facebook post', width: 1200, height: 630, note: 'Link/post image' },
  { id: 'x-post', label: 'X (Twitter) post', width: 1600, height: 900, note: '16:9' },
  { id: 'whatsapp-dp', label: 'WhatsApp DP', width: 500, height: 500, note: 'Profile square' },
  { id: 'a4-300', label: 'A4 print 300dpi', width: 2480, height: 3508, note: 'Full page print' },
];

const FAVICON_SIZES = [16, 32, 48, 64, 128, 180, 192, 512];

// Centre-crop rectangle to reach target aspect from source dimensions.
function centreCropRect(srcW, srcH, targetW, targetH) {
  if (!srcW || !srcH) return null;
  const srcRatio = srcW / srcH; const targetRatio = targetW / targetH;
  if (srcRatio > targetRatio) {
    const w = Math.round(srcH * targetRatio);
    return { originX: Math.round((srcW - w) / 2), originY: 0, width: w, height: srcH };
  }
  const h = Math.round(srcW / targetRatio);
  return { originX: 0, originY: Math.round((srcH - h) / 2), width: srcW, height: h };
}

// Binary-search JPEG quality so output <= targetBytes. encode(quality)
// must return {size, ...}. Returns best result (smallest under target,
// else smallest overall) with achieved size for honest reporting.
async function compressToTarget(encode, targetBytes, options = {}) {
  let lo = options.minQuality || 0.05; let hi = options.maxQuality || 0.95;
  let best = null; let smallest = null;
  for (let i = 0; i < 8; i++) {
    const q = (lo + hi) / 2;
    const result = await encode(q); // eslint-disable-line no-await-in-loop
    const entry = { ...result, quality: q };
    if (!smallest || entry.size < smallest.size) smallest = entry;
    if (entry.size <= targetBytes) { best = entry; lo = q; } else hi = q;
    if (hi - lo < 0.02) break;
  }
  const chosen = best || smallest;
  return { ...chosen, targetBytes, underTarget: chosen.size <= targetBytes };
}

// Grid layout for a collage of n images on a page (points).
function collageLayout(count, pageW = 595.28, pageH = 841.89, gap = 12, margin = 36) {
  const cols = count <= 1 ? 1 : count <= 4 ? 2 : count <= 9 ? 3 : 4;
  const rows = Math.ceil(count / cols);
  const cellW = (pageW - margin * 2 - gap * (cols - 1)) / cols;
  const cellH = (pageH - margin * 2 - gap * (rows - 1)) / rows;
  const cells = [];
  for (let i = 0; i < count; i++) {
    const col = i % cols; const row = Math.floor(i / cols);
    cells.push({
      x: margin + col * (cellW + gap),
      y: pageH - margin - (row + 1) * cellH - row * gap,
      width: cellW, height: cellH,
    });
  }
  return { cols, rows, cells };
}

/* ---------------- Everyday utilities ---------------- */

const UNITS = {
  length: { base: 'm', units: { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344 } },
  weight: { base: 'kg', units: { g: 0.001, kg: 1, lb: 0.45359237, oz: 0.028349523125, ton: 1000 } },
  volume: { base: 'L', units: { ml: 0.001, L: 1, gal: 3.785411784, cup: 0.2365882365 } },
  area: { base: 'm2', units: { m2: 1, ft2: 0.09290304, acre: 4046.8564224, hectare: 10000 } },
  data: { base: 'MB', units: { KB: 0.001, MB: 1, GB: 1000, TB: 1000000 } },
};

function convertUnit(category, value, from, to) {
  const group = UNITS[category];
  if (!group) throw new Error(`Unknown unit group: ${category}`);
  if (category === 'temperature') return convertTemperature(value, from, to);
  const f = group.units[from]; const t = group.units[to];
  if (f === undefined || t === undefined) throw new Error(`Unknown unit: ${from} or ${to}`);
  return (Number(value) * f) / t;
}
function convertTemperature(value, from, to) {
  const v = Number(value);
  const celsius = from === 'C' ? v : from === 'F' ? (v - 32) * 5 / 9 : v - 273.15;
  return to === 'C' ? celsius : to === 'F' ? celsius * 9 / 5 + 32 : celsius + 273.15;
}
UNITS.temperature = { base: 'C', units: { C: 1, F: 1, K: 1 } };

// Static reference rates (per 1 USD) — labelled in-app as approximate,
// not live. Update the date when rates are refreshed.
const CURRENCY = {
  updated: '2026-12-17',
  rates: { USD: 1, PKR: 279, EUR: 0.92, GBP: 0.79, INR: 85, AED: 3.67, SAR: 3.75, CNY: 7.25, JPY: 155, AUD: 1.52, CAD: 1.4 },
};
function convertCurrency(amount, from, to) {
  const f = CURRENCY.rates[from]; const t = CURRENCY.rates[to];
  if (!f || !t) throw new Error(`Unknown currency: ${from} or ${to}`);
  return (Number(amount) / f) * t;
}

function generatePassword(options = {}, rng = Math.random) {
  const length = Math.max(6, Math.min(64, options.length || 16));
  let pool = '';
  if (options.lowercase !== false) pool += 'abcdefghijkmnopqrstuvwxyz';
  if (options.uppercase !== false) pool += 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  if (options.numbers !== false) pool += '23456789';
  if (options.symbols) pool += '!@#$%^&*()-_=+[]{}<>?';
  if (!pool) throw new Error('Choose at least one character type.');
  let out = '';
  for (let i = 0; i < length; i++) out += pool[Math.floor(rng() * pool.length) % pool.length];
  return out;
}

function wordCount(text) {
  const s = String(text || '');
  const words = s.trim() ? s.trim().split(/\s+/).length : 0;
  return {
    words,
    characters: s.length,
    charactersNoSpaces: s.replace(/\s/g, '').length,
    sentences: (s.match(/[^.!?]+[.!?]+/g) || []).length,
    paragraphs: s.trim() ? s.trim().split(/\n\s*\n/).length : 0,
    readingMinutes: Math.max(words ? 1 : 0, Math.round(words / 200)),
  };
}

function formatJson(text, indent = 2) {
  const data = JSON.parse(String(text)); // throws with message on invalid
  return JSON.stringify(data, null, indent);
}
function validateJson(text) {
  try { JSON.parse(String(text)); return { valid: true, error: '' }; }
  catch (e) { return { valid: false, error: e.message }; }
}


function utf8Encode(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(++i);
      code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
      bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
  }
  return bytes;
}
function utf8Decode(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const a = bytes[i++];
    if (a < 0x80) out += String.fromCharCode(a);
    else if (a >= 0xc0 && a < 0xe0) out += String.fromCharCode(((a & 0x1f) << 6) | (bytes[i++] & 0x3f));
    else if (a >= 0xe0 && a < 0xf0) out += String.fromCharCode(((a & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
    else {
      const code = ((a & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
      const c = code - 0x10000;
      out += String.fromCharCode(0xd800 + (c >> 10), 0xdc00 + (c & 0x3ff));
    }
  }
  return out;
}

// UTF-8 safe Base64 for text.
function textToBase64(text) {
  const bytes = utf8Encode(String(text));
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]; const b = bytes[i + 1]; const c = bytes[i + 2];
    out += chars[a >> 2];
    out += chars[((a & 3) << 4) | ((b || 0) >> 4)];
    out += b === undefined ? '=' : chars[((b & 15) << 2) | ((c || 0) >> 6)];
    out += c === undefined ? '=' : chars[c & 63];
  }
  return out;
}
function base64ToText(b64) {
  const clean = String(b64).replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 === 1) {
    throw new Error('That is not valid Base64 text.');
  }
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes = [];
  for (let i = 0; i < clean.length; i += 4) {
    const a = chars.indexOf(clean[i]); const b = chars.indexOf(clean[i + 1]);
    const c = clean[i + 2] === '=' ? -1 : chars.indexOf(clean[i + 2]);
    const d = clean[i + 3] === '=' ? -1 : chars.indexOf(clean[i + 3]);
    bytes.push((a << 2) | (b >> 4));
    if (c >= 0) bytes.push(((b & 15) << 4) | (c >> 2));
    if (d >= 0) bytes.push(((c & 3) << 6) | d);
  }
  return utf8Decode(bytes);
}

// Colour converter: hex <-> rgb <-> hsl
function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) throw new Error('Enter a hex colour like #5B3DF0');
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
}
function rgbToHex(r, g, b) {
  const part = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`.toUpperCase();
}
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b); const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: Math.round(l * 100) };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: Math.round(h * 60), s: Math.round(s * 100), l: Math.round(l * 100) };
}
function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360; s /= 100; l /= 100;
  if (s === 0) { const v = Math.round(l * 255); return { r: v, g: v, b: v }; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t) => {
    let tt = t; if (tt < 0) tt += 1; if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return {
    r: Math.round(hue(h + 1 / 3) * 255),
    g: Math.round(hue(h) * 255),
    b: Math.round(hue(h - 1 / 3) * 255),
  };
}
function describeColor(hex) {
  const { r, g, b } = hexToRgb(hex);
  const hsl = rgbToHsl(r, g, b);
  return {
    hex: rgbToHex(r, g, b), r, g, b,
    rgb: `rgb(${r}, ${g}, ${b})`,
    hsl: `hsl(${hsl.h}, ${hsl.s}%, ${hsl.l}%)`,
    ...hsl,
  };
}

/* ---------------- Profile / history export-import ---------------- */

function validateProfile(input) {
  const name = String((input && input.name) || '').trim().slice(0, 60);
  const email = String((input && input.email) || '').trim().slice(0, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter a valid email address, or leave it blank.');
  }
  return { name, email };
}

function exportHistory(history, profile) {
  return JSON.stringify({
    app: 'ConvertHive', kind: 'history-export', version: 1,
    exportedAt: new Date().toISOString(),
    profile: profile || null,
    history: Array.isArray(history) ? history : [],
  }, null, 2);
}

function importHistory(text) {
  let data;
  try { data = JSON.parse(String(text)); } catch (e) {
    throw new Error('That file is not a ConvertHive history export (invalid JSON).');
  }
  const rows = Array.isArray(data) ? data : data && data.history;
  if (!Array.isArray(rows)) throw new Error('That file is not a ConvertHive history export.');
  const clean = rows.filter((h) => h && typeof h.name === 'string' && typeof h.at === 'string')
    .map((h) => ({
      id: String(h.id || `${Date.parse(h.at) || Date.now()}-${h.name}`),
      name: h.name, uri: typeof h.uri === 'string' ? h.uri : '',
      size: Number(h.size) || 0, from: h.from || '', to: h.to || '', at: h.at,
    }));
  return { history: clean, profile: data && data.profile ? validateProfile(data.profile) : null };
}

module.exports = {
  watermarkPdf, pageNumbersPdf, addTextPdf, reorderPages, deletePages,
  rotatePages, signPdf, getFormFields, fillFormFields, parsePageList,
  IMAGE_PRESETS, FAVICON_SIZES, centreCropRect, compressToTarget, collageLayout,
  UNITS, convertUnit, CURRENCY, convertCurrency, generatePassword, wordCount,
  formatJson, validateJson, textToBase64, base64ToText,
  hexToRgb, rgbToHex, rgbToHsl, hslToRgb, describeColor,
  validateProfile, exportHistory, importHistory,
};
