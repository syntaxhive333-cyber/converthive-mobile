// Extra on-device conversions — pure JS, existing deps only (jszip, pdf-lib).
// Runs offline in the app and in plain Node for unit tests.
'use strict';

const JSZip = require('jszip');
const { PDFDocument, PDFName, PDFArray, PDFRawStream, decodePDFRawStream } = require('pdf-lib');
const pure = require('./pure');
const { decodeEntities, escapeHtml, htmlBlocks, bytesToText } = pure;

/* ---------------- generic XML text helpers ---------------- */
function xmlTexts(xml, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g');
  return [...String(xml).matchAll(re)].map((m) => decodeEntities(m[1].replace(/<[^>]+>/g, '')));
}

/* ---------------- PPTX ---------------- */
async function pptxToBlocks(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const slides = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]));
  if (!slides.length) throw new Error('No slides found in this PowerPoint file.');
  const blocks = [];
  for (let i = 0; i < slides.length; i++) {
    const xml = await zip.file(slides[i]).async('string');
    blocks.push({ type: 'h2', text: `Slide ${i + 1}` });
    const paras = [...xml.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)];
    let first = true;
    for (const p of paras) {
      const text = xmlTexts(p[1], 'a:t').join('');
      if (!text.trim()) continue;
      blocks.push({ type: first ? 'h3' : 'li', text: text.trim() });
      first = false;
    }
  }
  return blocks;
}

/* ---------------- ODT / ODP (OpenDocument) ---------------- */
async function odtToBlocks(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const content = zip.file('content.xml');
  if (!content) throw new Error('This OpenDocument file could not be read (missing content.xml).');
  const xml = await content.async('string');
  const blocks = [];
  const tokenRe = /<text:h[^>]*text:outline-level="([1-6])"[^>]*>([\s\S]*?)<\/text:h>|<text:p[^>]*>([\s\S]*?)<\/text:p>|<table:table-row[^>]*>([\s\S]*?)<\/table:table-row>/g;
  let m;
  const clean = (s) => decodeEntities(String(s).replace(/<text:s[^>]*\/>/g, ' ').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
  while ((m = tokenRe.exec(xml))) {
    if (m[2] !== undefined) {
      const text = clean(m[2]);
      if (text) blocks.push({ type: `h${m[1]}`, text });
    } else if (m[3] !== undefined) {
      const text = clean(m[3]);
      if (text) blocks.push({ type: 'p', text });
    } else if (m[4] !== undefined) {
      const cells = [...m[4].matchAll(/<table:table-cell[^>]*>([\s\S]*?)<\/table:table-cell>/g)].map((c) => clean(c[1]));
      if (cells.some(Boolean)) blocks.push({ type: 'p', text: cells.join('  |  ') });
    }
  }
  if (!blocks.length) throw new Error('No readable text found in this OpenDocument file.');
  return blocks;
}

/* ---------------- EPUB ---------------- */
async function epubToBlocks(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  let opfPath = null;
  const container = zip.file('META-INF/container.xml');
  if (container) {
    const cx = await container.async('string');
    const mm = /full-path="([^"]+\.opf)"/.exec(cx);
    if (mm) opfPath = mm[1];
  }
  if (!opfPath) opfPath = Object.keys(zip.files).find((n) => n.endsWith('.opf'));
  let order = [];
  if (opfPath && zip.file(opfPath)) {
    const opf = await zip.file(opfPath).async('string');
    const dir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
    const manifest = {};
    for (const it of opf.matchAll(/<item\s[^>]*>/g)) {
      const id = (/id="([^"]+)"/.exec(it[0]) || [])[1];
      const href = (/href="([^"]+)"/.exec(it[0]) || [])[1];
      if (id && href) manifest[id] = dir + decodeURIComponent(href);
    }
    for (const ref of opf.matchAll(/<itemref\s[^>]*idref="([^"]+)"/g)) {
      if (manifest[ref[1]]) order.push(manifest[ref[1]]);
    }
  }
  if (!order.length) {
    order = Object.keys(zip.files).filter((n) => /\.(x?html?)$/i.test(n)).sort();
  }
  const blocks = [];
  for (const path of order) {
    const f = zip.file(path);
    if (!f) continue;
    const html = await f.async('string');
    blocks.push(...htmlBlocks(html));
  }
  if (!blocks.length) throw new Error('No readable text found in this ebook.');
  return blocks;
}

/* ---------------- RTF ---------------- */
function rtfToBlocks(text) {
  let src = String(text);
  // Drop font/color/info tables and destinations we don't render
  src = src.replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object|header|footer|footnote)[\s\S]*?\}\}/g, '');
  src = src.replace(/\\u(-?\d+)\??/g, (_, n) => {
    let code = Number(n);
    if (code < 0) code += 65536;
    return String.fromCharCode(code);
  });
  src = src.replace(/\\'([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  src = src
    .replace(/\\par[d]?\b/g, '\n\n')
    .replace(/\\line\b/g, '\n')
    .replace(/\\tab\b/g, '\t')
    .replace(/\\bullet\b/g, '• ')
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\r/g, '');
  const blocks = src.split(/\n{2,}/).map((p) => p.replace(/\n/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean).map((t) => ({ type: 'p', text: t }));
  if (!blocks.length) throw new Error('No readable text found in this RTF file.');
  return blocks;
}

/* ---------------- Legacy DOC / PPT (binary) text extraction ---------------- */
function legacyBinaryToBlocks(bytes) {
  // Best-effort honest text extraction: collect UTF-16LE and Latin-1
  // printable runs (Word 97-2003 / PowerPoint binary store text this way).
  const runs = [];
  let cur = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const lo = bytes[i]; const hi = bytes[i + 1];
    if (hi === 0 && lo >= 32 && lo < 127) cur += String.fromCharCode(lo);
    else if (hi === 0 && (lo === 13 || lo === 10)) cur += '\n';
    else {
      if (cur.trim().length >= 4) runs.push(cur);
      cur = '';
    }
  }
  if (cur.trim().length >= 4) runs.push(cur);
  const seen = new Set();
  const blocks = [];
  for (const run of runs) {
    for (const line of run.split(/\n+/)) {
      const t = line.replace(/\s+/g, ' ').trim();
      // Skip binary noise: need mostly letters/spaces
      if (t.length < 4) continue;
      const letters = (t.match(/[A-Za-z ]/g) || []).length;
      if (letters / t.length < 0.7) continue;
      if (seen.has(t)) continue;
      seen.add(t);
      blocks.push({ type: 'p', text: t });
    }
  }
  if (!blocks.length) throw new Error('No readable text could be extracted from this legacy Office file.');
  return blocks;
}

/* ---------------- Blocks -> DOCX (real OOXML) ---------------- */
async function blocksToDocx(blocks, title) {
  const para = (b) => {
    const heading = /^h([1-6])$/.exec(b.type);
    const runs = b.runs && b.runs.length ? b.runs : [{ text: b.text, bold: !!heading, italic: !!b.italic }];
    const runXml = runs.map((r) => {
      const rPr = (r.bold || r.italic)
        ? `<w:rPr>${r.bold ? '<w:b/>' : ''}${r.italic ? '<w:i/>' : ''}</w:rPr>` : '';
      return `<w:r>${rPr}<w:t xml:space="preserve">${escapeHtml(r.text)}</w:t></w:r>`;
    }).join('');
    const pPr = heading
      ? `<w:pPr><w:pStyle w:val="Heading${heading[1]}"/></w:pPr>`
      : b.type === 'li' ? '<w:pPr><w:pStyle w:val="ListParagraph"/></w:pPr>' : '';
    const prefix = b.type === 'li' ? '<w:r><w:t xml:space="preserve">• </w:t></w:r>' : '';
    return `<w:p>${pPr}${prefix}${runXml}</w:p>`;
  };
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${blocks.map(para).join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>`;
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:sz w:val="22"/></w:rPr></w:style>
${[1, 2, 3, 4, 5, 6].map((n) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${36 - n * 3}"/></w:rPr></w:style>`).join('')}
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720"/></w:pPr></w:style>
</w:styles>`;
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`);
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file('docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escapeHtml(title || 'Converted by ConvertHive')}</dc:title><dc:creator>ConvertHive by Syntax Hive</dc:creator></cp:coreProperties>`);
  zip.file('word/document.xml', documentXml);
  zip.file('word/styles.xml', stylesXml);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

function blocksToMarkdown(blocks) {
  return blocks.map((b) => {
    const h = /^h([1-6])$/.exec(b.type);
    if (h) return `${'#'.repeat(Number(h[1]))} ${b.text}`;
    if (b.type === 'li') return `- ${b.text}`;
    return b.text;
  }).join('\n\n') + '\n';
}

/* ---------------- PDF text extraction + compress ---------------- */
function pdfStringDecode(raw) {
  // raw: contents of a (...) literal string, escapes still present
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === '\\' && i + 1 < raw.length) {
      const n = raw[++i];
      if (n === 'n') out += '\n';
      else if (n === 'r') out += '\r';
      else if (n === 't') out += '\t';
      else if (n >= '0' && n <= '7') {
        let oct = n;
        while (oct.length < 3 && raw[i + 1] >= '0' && raw[i + 1] <= '7') oct += raw[++i];
        out += String.fromCharCode(parseInt(oct, 8));
      } else out += n;
    } else out += c;
  }
  return out;
}
function hexStringDecode(hex) {
  const clean = hex.replace(/\s+/g, '');
  const bytes = [];
  for (let i = 0; i + 1 < clean.length; i += 2) bytes.push(parseInt(clean.substr(i, 2), 16));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    return out;
  }
  return bytes.map((b) => String.fromCharCode(b)).join('');
}

async function pdfToBlocks(bytes) {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const blocks = [];
  for (const page of doc.getPages()) {
    const contents = page.node.get(PDFName.of('Contents'));
    if (!contents) continue;
    const streams = [];
    const collect = (obj) => {
      const resolved = doc.context.lookup(obj);
      if (resolved instanceof PDFArray) resolved.asArray().forEach(collect);
      else if (resolved instanceof PDFRawStream) streams.push(resolved);
    };
    collect(contents);
    let text = '';
    for (const stream of streams) {
      let decoded;
      try { decoded = decodePDFRawStream(stream).decode(); } catch (e) { continue; }
      const content = bytesToText(decoded instanceof Uint8Array ? decoded : new Uint8Array(decoded));
      // Tokenise text-showing operators
      const re = /\((?:\\.|[^()\\])*\)\s*(?:Tj|'|")|\[(?:[^\]])*\]\s*TJ|<([0-9A-Fa-f\s]+)>\s*(?:Tj|'|")|\b(?:Td|TD|T\*)\b/g;
      let m;
      while ((m = re.exec(content))) {
        const tok = m[0];
        if (/^(?:Td|TD|T\*)$/.test(tok)) { text += '\n'; continue; }
        if (tok.startsWith('[')) {
          for (const s of tok.matchAll(/\((?:\\.|[^()\\])*\)|<([0-9A-Fa-f\s]+)>/g)) {
            text += s[1] !== undefined ? hexStringDecode(s[1]) : pdfStringDecode(s[0].slice(1, -1));
          }
          text += ' ';
        } else if (tok.startsWith('<')) {
          text += hexStringDecode(m[1] || '');
        } else {
          const lit = /^\(((?:\\.|[^()\\])*)\)/.exec(tok);
          if (lit) text += pdfStringDecode(lit[1]);
        }
        if (/'|"$/.test(tok.trim())) text += '\n';
      }
      text += '\n';
    }
    for (const para of text.split(/\n{2,}/)) {
      const t = para.replace(/[ \t]+/g, ' ').replace(/\n/g, ' ').trim();
      if (t) blocks.push({ type: 'p', text: t });
    }
  }
  if (!blocks.length) {
    throw new Error('No extractable text in this PDF (it may be a scanned image — OCR is not available on-device yet).');
  }
  return blocks;
}

async function compressPdf(bytes) {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  doc.setProducer('ConvertHive by Syntax Hive');
  const out = await doc.save({ useObjectStreams: true, addDefaultPage: false });
  // Never return a larger file than the original
  return out.length < bytes.length ? out : bytes;
}

/* ---------------- YAML (basic subset) ---------------- */
function jsonToYaml(data, indent) {
  const pad = '  '.repeat(indent || 0);
  if (Array.isArray(data)) {
    if (!data.length) return '[]\n';
    return data.map((v) => (v && typeof v === 'object')
      ? `${pad}-\n${jsonToYaml(v, (indent || 0) + 1)}`
      : `${pad}- ${yamlScalar(v)}\n`).join('');
  }
  if (data && typeof data === 'object') {
    const entries = Object.entries(data);
    if (!entries.length) return '{}\n';
    return entries.map(([k, v]) => (v && typeof v === 'object')
      ? `${pad}${k}:\n${jsonToYaml(v, (indent || 0) + 1)}`
      : `${pad}${k}: ${yamlScalar(v)}\n`).join('');
  }
  return `${pad}${yamlScalar(data)}\n`;
}
function yamlScalar(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  const s = String(v);
  return /[:#\n]|^\s|\s$/.test(s) ? JSON.stringify(s) : s;
}
function yamlToJson(text) {
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
  let pos = 0;
  const indentOf = (l) => l.match(/^ */)[0].length;
  function parseBlock(minIndent) {
    if (pos >= lines.length) return null;
    const isList = lines[pos].trim().startsWith('- ');
    if (isList) {
      const arr = [];
      while (pos < lines.length && indentOf(lines[pos]) >= minIndent && lines[pos].trim().startsWith('-')) {
        const rest = lines[pos].trim().replace(/^-\s?/, '');
        pos++;
        if (!rest) arr.push(parseBlock(minIndent + 1));
        else if (/^[^:]+:\s/.test(rest) || /^[^:]+:$/.test(rest)) {
          // inline first key of a mapping item
          const obj = {};
          const [k, ...vparts] = rest.split(':');
          const v = vparts.join(':').trim();
          obj[k.trim()] = v ? yamlValue(v) : parseBlock(minIndent + 2);
          const sub = parseBlock(minIndent + 1);
          if (sub && typeof sub === 'object' && !Array.isArray(sub)) Object.assign(obj, sub);
          arr.push(obj);
        } else arr.push(yamlValue(rest));
      }
      return arr;
    }
    const obj = {};
    while (pos < lines.length && indentOf(lines[pos]) >= minIndent && !lines[pos].trim().startsWith('-')) {
      const line = lines[pos].trim();
      const idx = line.indexOf(':');
      if (idx === -1) { pos++; continue; }
      const key = line.slice(0, idx).trim();
      const val = line.slice(idx + 1).trim();
      pos++;
      obj[key] = val ? yamlValue(val) : parseBlock(minIndent + 1);
    }
    return obj;
  }
  function yamlValue(v) {
    if (v === 'null' || v === '~') return null;
    if (v === 'true') return true;
    if (v === 'false') return false;
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      try { return JSON.parse(v.replace(/^'/, '"').replace(/'$/, '"')); } catch (e) { return v.slice(1, -1); }
    }
    if (v.startsWith('[') && v.endsWith(']')) return v.slice(1, -1).split(',').map((s) => yamlValue(s.trim())).filter((s) => s !== '');
    return v;
  }
  const result = parseBlock(0);
  if (result === null || (typeof result === 'object' && !Object.keys(result).length)) {
    throw new Error('This YAML file could not be parsed.');
  }
  return result;
}

module.exports = {
  pptxToBlocks, odtToBlocks, epubToBlocks, rtfToBlocks, legacyBinaryToBlocks,
  blocksToDocx, blocksToMarkdown, pdfToBlocks, compressPdf,
  jsonToYaml, yamlToJson,
};
