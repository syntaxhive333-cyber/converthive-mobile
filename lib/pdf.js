// PDF tools with pdf-lib — pure JS, fully offline.
'use strict';

const { PDFDocument, StandardFonts, degrees, rgb } = require('pdf-lib');

const PAGE_W = 595.28; // A4 pt
const PAGE_H = 841.89;
const MARGIN = 48;

function sanitize(text) {
  // StandardFonts (WinAnsi) cannot encode some unicode; map common ones.
  return String(text)
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-').replace(/…/g, '...')
    .replace(/•/g, '-').replace(/ /g, ' ')
    .split('').map((ch) => (ch.charCodeAt(0) > 255 ? '?' : ch)).join('');
}

function wrapText(text, font, size, maxWidth) {
  const lines = [];
  for (const paragraph of String(text).split('\n')) {
    if (!paragraph.trim()) { lines.push(''); continue; }
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const trial = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(sanitize(trial), size) > maxWidth && line) {
        lines.push(line); line = word;
      } else line = trial;
      // Very long single word: hard-split
      while (font.widthOfTextAtSize(sanitize(line), size) > maxWidth && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(sanitize(line.slice(0, cut)), size) > maxWidth) cut--;
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

const HEADING_SIZES = { h1: 22, h2: 18, h3: 15, h4: 13, h5: 12, h6: 11 };

// blocks: [{type, text, runs?}] -> PDF bytes with headings/bold/italic kept.
async function blocksToPdf(blocks, title) {
  const doc = await PDFDocument.create();
  doc.setTitle(title || 'Converted by ConvertHive');
  doc.setProducer('ConvertHive by Syntax Hive');
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const boldItalic = await doc.embedFont(StandardFonts.HelveticaBoldOblique);
  const pick = (r) => (r && r.bold && r.italic ? boldItalic : r && r.bold ? bold : r && r.italic ? italic : regular);

  let page = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;
  const maxWidth = PAGE_W - MARGIN * 2;
  const ensure = (needed) => {
    if (y - needed < MARGIN) { page = doc.addPage([PAGE_W, PAGE_H]); y = PAGE_H - MARGIN; }
  };

  for (const block of blocks) {
    const isHeading = /^h[1-6]$/.test(block.type);
    const size = isHeading ? HEADING_SIZES[block.type] : 11;
    const lineHeight = size * 1.45;
    const indent = block.type === 'li' ? 18 : 0;
    const runs = block.runs && block.runs.length
      ? block.runs
      : [{ text: block.text, bold: isHeading, italic: !!block.italic }];
    // Flatten runs into words with style, then wrap by measured width.
    const words = [];
    runs.forEach((r) => {
      String(r.text).split(/(\s+)/).forEach((part) => {
        if (part) words.push({ text: part, bold: !!r.bold || isHeading, italic: !!r.italic });
      });
    });
    if (block.type === 'li') words.unshift({ text: '-  ', bold: false, italic: false });

    let lineWords = []; let lineWidth = 0;
    const drawLine = () => {
      ensure(lineHeight);
      let x = MARGIN + indent;
      for (const w of lineWords) {
        const f = pick(w);
        const t = sanitize(w.text);
        page.drawText(t, { x, y, size, font: f, color: rgb(0.09, 0.07, 0.16) });
        x += f.widthOfTextAtSize(t, size);
      }
      y -= lineHeight;
      lineWords = []; lineWidth = 0;
    };
    for (const w of words) {
      if (w.text.includes('\n')) { if (lineWords.length) drawLine(); continue; }
      const f = pick(w);
      const wWidth = f.widthOfTextAtSize(sanitize(w.text), size);
      if (lineWidth + wWidth > maxWidth - indent && lineWords.length) drawLine();
      if (!lineWords.length && /^\s+$/.test(w.text)) continue;
      lineWords.push(w); lineWidth += wWidth;
    }
    if (lineWords.length) drawLine();
    y -= isHeading ? 6 : 8; // paragraph spacing
  }
  return doc.save();
}

async function textToPdf(text, title) {
  const blocks = String(text).split(/\n{2,}/).map((p) => ({ type: 'p', text: p.replace(/\n/g, ' ') }));
  return blocksToPdf(blocks.length ? blocks : [{ type: 'p', text: '' }], title);
}

async function imageToPdf(imageBytes, format) {
  const doc = await PDFDocument.create();
  const img = format === 'png' ? await doc.embedPng(imageBytes) : await doc.embedJpg(imageBytes);
  const landscape = img.width > img.height;
  const page = doc.addPage(landscape ? [PAGE_H, PAGE_W] : [PAGE_W, PAGE_H]);
  const { width: pw, height: ph } = page.getSize();
  const scale = Math.min((pw - 48) / img.width, (ph - 48) / img.height);
  const w = img.width * scale; const h = img.height * scale;
  page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
  return doc.save();
}

async function mergePdfs(listOfBytes) {
  const out = await PDFDocument.create();
  for (const bytes of listOfBytes) {
    const src = await PDFDocument.load(bytes);
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p) => out.addPage(p));
  }
  return out.save();
}

async function splitPdf(bytes) {
  const src = await PDFDocument.load(bytes);
  const parts = [];
  for (let i = 0; i < src.getPageCount(); i++) {
    const out = await PDFDocument.create();
    const [page] = await out.copyPages(src, [i]);
    out.addPage(page);
    parts.push({ page: i + 1, bytes: await out.save() });
  }
  return parts;
}

async function rotatePdf(bytes, angle) {
  const doc = await PDFDocument.load(bytes);
  doc.getPages().forEach((page) => {
    const current = page.getRotation().angle || 0;
    page.setRotation(degrees((current + (angle || 90)) % 360));
  });
  return doc.save();
}

// rangeText like "1-3,5" (1-based). Returns PDF bytes with those pages.
async function extractPages(bytes, rangeText) {
  const src = await PDFDocument.load(bytes);
  const total = src.getPageCount();
  const wanted = [];
  for (const part of String(rangeText || '').split(',')) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (!m) continue;
    const start = Number(m[1]); const end = m[2] ? Number(m[2]) : start;
    for (let p = Math.min(start, end); p <= Math.max(start, end); p++) {
      if (p >= 1 && p <= total && !wanted.includes(p - 1)) wanted.push(p - 1);
    }
  }
  if (!wanted.length) throw new Error(`Enter pages between 1 and ${total}, e.g. 1-3,5`);
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, wanted);
  pages.forEach((p) => out.addPage(p));
  return out.save();
}

async function pdfInfo(bytes) {
  const doc = await PDFDocument.load(bytes);
  return {
    pages: doc.getPageCount(),
    title: doc.getTitle() || '',
    author: doc.getAuthor() || '',
  };
}

module.exports = { blocksToPdf, textToPdf, imageToPdf, mergePdfs, splitPdf, rotatePdf, extractPages, pdfInfo, wrapText, sanitize };
