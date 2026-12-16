// Pure conversion helpers — no React Native, no network. Runs on-device
// (offline) and in plain Node for unit tests.
'use strict';

function extOf(name) {
  const i = String(name || '').lastIndexOf('.');
  return i >= 0 ? String(name).slice(i + 1).toLowerCase() : '';
}
function baseOf(name) {
  const i = String(name || '').lastIndexOf('.');
  return i >= 0 ? String(name).slice(0, i) : String(name || 'file');
}
function formatSize(bytes) {
  if (bytes === null || bytes === undefined) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function decodeEntities(s) {
  return String(s)
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

/* ---------------- CSV ---------------- */
function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let inQuotes = false;
  const src = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i]; const next = src[i + 1];
    if (inQuotes) {
      if (c === '"' && next === '"') { cell += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else cell += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.length > 1 || (r[0] || '').trim() !== '');
}
function csvToObjects(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const headers = rows[0].map((h) => h.trim() || 'column');
  return rows.slice(1).map((r) => {
    const obj = {};
    headers.forEach((h, i) => { obj[h] = r[i] !== undefined ? r[i] : ''; });
    return obj;
  });
}
function escapeCsv(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function objectsToCsv(data) {
  const arr = Array.isArray(data) ? data : [data];
  if (!arr.length) return '';
  if (typeof arr[0] !== 'object' || arr[0] === null) return ['value', ...arr.map(escapeCsv)].join('\n');
  const headers = [...new Set(arr.flatMap((o) => Object.keys(o)))];
  const lines = [headers.map(escapeCsv).join(',')];
  for (const o of arr) lines.push(headers.map((h) => escapeCsv(o[h])).join(','));
  return lines.join('\n');
}
function rowsToHtmlTable(rows, title) {
  const table = rows.map((r, i) =>
    `<tr>${r.map((c) => `<${i === 0 ? 'th' : 'td'}>${escapeHtml(c)}</${i === 0 ? 'th' : 'td'}>`).join('')}</tr>`
  ).join('\n');
  return `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title || 'ConvertHive')}</title></head><body><table border="1" cellspacing="0" cellpadding="6">\n${table}\n</table></body></html>`;
}

/* ---------------- Markdown / HTML ---------------- */
function markdownBlocks(md) {
  // Returns styled blocks: {type:'h1'..'h6'|'p'|'li', text, boldSpans:[{text,bold,italic}]}
  const blocks = [];
  for (const raw of String(md).split(/\r?\n/)) {
    const h = raw.match(/^(#{1,6})\s+(.*)$/);
    const li = raw.match(/^\s*[-*]\s+(.*)$/);
    const quote = raw.match(/^\s*>\s?(.*)$/);
    if (h) blocks.push({ type: `h${h[1].length}`, text: stripInline(h[2]) });
    else if (li) blocks.push({ type: 'li', text: stripInline(li[1]) });
    else if (quote) blocks.push({ type: 'p', text: stripInline(quote[1]), italic: true });
    else if (raw.trim()) blocks.push({ type: 'p', text: stripInline(raw.trim()) });
  }
  return blocks;
}
function stripInline(s) {
  return String(s).replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*(.+?)\*/g, '$1')
    .replace(/`(.+?)`/g, '$1').replace(/\[(.+?)\]\((.+?)\)/g, '$1');
}
function markdownToHtml(md, title) {
  const inline = (s) => escapeHtml(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/\[(.+?)\]\((.+?)\)/g, '<a href="$2">$1</a>');
  const out = []; let inList = false;
  for (const line of String(md).split(/\r?\n/)) {
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    const li = line.match(/^\s*[-*]\s+(.*)$/);
    if (h) { if (inList) { out.push('</ul>'); inList = false; } out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); }
    else if (li) { if (!inList) { out.push('<ul>'); inList = true; } out.push(`<li>${inline(li[1])}</li>`); }
    else if (!line.trim()) { if (inList) { out.push('</ul>'); inList = false; } }
    else { if (inList) { out.push('</ul>'); inList = false; } out.push(`<p>${inline(line)}</p>`); }
  }
  if (inList) out.push('</ul>');
  return `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title || 'Converted by ConvertHive')}</title></head>\n<body>\n${out.join('\n')}\n</body>\n</html>`;
}
function htmlBlocks(html) {
  const src = String(html).replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
  const blocks = [];
  const re = /<(h[1-6]|p|li|tr|div|br)[^>]*>([\s\S]*?)(?=<\/?(?:h[1-6]|p|li|tr|div|br|ul|ol|table|body|html)[\s>]|$)/gi;
  let m;
  while ((m = re.exec(src))) {
    const tag = m[1].toLowerCase();
    let inner = m[2] || '';
    if (tag === 'tr') {
      const cells = [...inner.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => cleanText(c[1]));
      if (cells.length) blocks.push({ type: 'p', text: cells.join('  |  ') });
      continue;
    }
    const text = cleanText(inner);
    if (text) blocks.push({ type: tag === 'div' || tag === 'br' ? 'p' : tag, text });
  }
  if (!blocks.length) {
    const text = cleanText(src);
    if (text) blocks.push({ type: 'p', text });
  }
  return blocks;
}
function cleanText(s) {
  return decodeEntities(String(s).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}
function htmlToText(html) {
  return htmlBlocks(html).map((b) => (b.type === 'li' ? `• ${b.text}` : b.text)).join('\n\n');
}
function blocksToText(blocks) {
  return blocks.map((b) => (b.type === 'li' ? `• ${b.text}` : b.text)).join('\n\n');
}
function blocksToHtml(blocks, title) {
  const body = blocks.map((b) => {
    const inner = (b.runs && b.runs.length)
      ? b.runs.map((r) => {
          let t = escapeHtml(r.text);
          if (r.bold) t = `<strong>${t}</strong>`;
          if (r.italic) t = `<em>${t}</em>`;
          return t;
        }).join('')
      : escapeHtml(b.text);
    if (/^h[1-6]$/.test(b.type)) return `<${b.type}>${inner}</${b.type}>`;
    if (b.type === 'li') return `<ul><li>${inner}</li></ul>`;
    return `<p>${inner}</p>`;
  }).join('\n');
  return `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title || 'Converted by ConvertHive')}</title></head>\n<body>\n${body}\n</body>\n</html>`;
}

/* ---------------- JSON / XML ---------------- */
function jsonToXml(data, root) {
  const build = (value, key) => {
    const safeKey = String(key).replace(/[^A-Za-z0-9_.-]/g, '_').replace(/^([0-9])/, '_$1') || 'item';
    if (Array.isArray(value)) return value.map((v) => build(v, safeKey)).join('');
    if (value && typeof value === 'object') {
      const inner = Object.entries(value).map(([k, v]) => build(v, k)).join('');
      return `<${safeKey}>${inner}</${safeKey}>`;
    }
    return `<${safeKey}>${escapeHtml(value === null || value === undefined ? '' : String(value))}</${safeKey}>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n${build(data, root || 'root')}`;
}
function xmlToJson(xml) {
  const src = String(xml).replace(/<\?xml[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  let pos = 0;
  function parseElement() {
    const open = /^<([A-Za-z_][\w.-]*)((?:\s+[^>]*?)?)(\/?)>/.exec(src.slice(pos));
    if (!open) throw new Error('This XML file could not be parsed.');
    const [, tag, , selfClose] = open;
    pos += open[0].length;
    if (selfClose) return { tag, value: '' };
    const children = {}; let text = ''; let hasChildren = false;
    while (pos < src.length) {
      if (src.startsWith(`</${tag}>`, pos)) { pos += tag.length + 3; break; }
      if (src[pos] === '<') {
        const child = parseElement(); hasChildren = true;
        if (children[child.tag] === undefined) children[child.tag] = child.value;
        else if (Array.isArray(children[child.tag])) children[child.tag].push(child.value);
        else children[child.tag] = [children[child.tag], child.value];
      } else {
        const next = src.indexOf('<', pos);
        text += decodeEntities(src.slice(pos, next === -1 ? src.length : next));
        pos = next === -1 ? src.length : next;
      }
    }
    return { tag, value: hasChildren ? children : text.trim() };
  }
  while (pos < src.length && src[pos] !== '<') pos++;
  const root = parseElement();
  return { [root.tag]: root.value };
}

/* ---------------- Base64 / bytes (no Buffer in RN) ---------------- */
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function bytesToBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]; const b = bytes[i + 1]; const c = bytes[i + 2];
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | ((b || 0) >> 4)];
    out += b === undefined ? '=' : B64[((b & 15) << 2) | ((c || 0) >> 6)];
    out += c === undefined ? '=' : B64[c & 63];
  }
  return out;
}
function base64ToBytes(b64) {
  const clean = String(b64).replace(/[^A-Za-z0-9+/=]/g, '');
  const len = Math.floor((clean.length * 3) / 4);
  const bytes = new Uint8Array(len);
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64.indexOf(clean[i]); const b = B64.indexOf(clean[i + 1]);
    const c = clean[i + 2] === '=' ? -1 : B64.indexOf(clean[i + 2]);
    const d = clean[i + 3] === '=' ? -1 : B64.indexOf(clean[i + 3]);
    if (p < len) bytes[p++] = (a << 2) | (b >> 4);
    if (c >= 0 && p < len) bytes[p++] = ((b & 15) << 4) | (c >> 2);
    if (d >= 0 && p < len) bytes[p++] = ((c & 3) << 6) | d;
  }
  return bytes.slice(0, p);
}
function textToBytes(text) {
  // UTF-8 encode without TextEncoder dependency issues
  const utf8 = unescape(encodeURIComponent(String(text)));
  const bytes = new Uint8Array(utf8.length);
  for (let i = 0; i < utf8.length; i++) bytes[i] = utf8.charCodeAt(i);
  return bytes;
}
function bytesToText(bytes) {
  let bin = '';
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  try { return decodeURIComponent(escape(bin)); } catch (e) { return bin; }
}

module.exports = {
  extOf, baseOf, formatSize, escapeHtml, decodeEntities,
  parseCsv, csvToObjects, objectsToCsv, rowsToHtmlTable,
  markdownBlocks, markdownToHtml, htmlBlocks, htmlToText, blocksToText, blocksToHtml,
  jsonToXml, xmlToJson,
  bytesToBase64, base64ToBytes, textToBytes, bytesToText,
};
