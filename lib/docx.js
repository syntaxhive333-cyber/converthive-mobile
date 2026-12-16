// DOCX parser — pure JS, offline. Unzips word/document.xml (JSZip) and
// preserves paragraphs, heading styles, bold/italic runs, lists and tables.
'use strict';

const { decodeEntities } = require('./pure');

function attr(tag, name) {
  const m = new RegExp(`${name}="([^"]*)"`).exec(tag);
  return m ? m[1] : '';
}

function parseRuns(pXml) {
  const runs = [];
  const runRe = /<w:r(?:\s[^>]*)?>([\s\S]*?)<\/w:r>/g;
  let m;
  while ((m = runRe.exec(pXml))) {
    const inner = m[1];
    const rPr = (/<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(inner) || [])[1] || '';
    const bold = /<w:b(?:\s[^>]*)?\/?>/.test(rPr) && !/<w:b[^>]*w:val="(?:false|0)"/.test(rPr);
    const italic = /<w:i(?:\s[^>]*)?\/?>/.test(rPr) && !/<w:i[^>]*w:val="(?:false|0)"/.test(rPr);
    let text = '';
    const tRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/?>|<w:br\s*\/?>/g;
    let t;
    while ((t = tRe.exec(inner))) {
      if (t[1] !== undefined) text += decodeEntities(t[1]);
      else if (t[0].startsWith('<w:tab')) text += '\t';
      else text += '\n';
    }
    if (text) runs.push({ text, bold, italic });
  }
  // Hyperlink text lives outside w:r sometimes — catch stray w:t not in runs
  if (!runs.length) {
    const texts = [...pXml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((x) => decodeEntities(x[1]));
    if (texts.length) runs.push({ text: texts.join(''), bold: false, italic: false });
  }
  return runs;
}

function paragraphBlock(pXml) {
  const pPr = (/<w:pPr>([\s\S]*?)<\/w:pPr>/.exec(pXml) || [])[1] || '';
  const styleTag = (/<w:pStyle[^>]*>/.exec(pPr) || [])[0] || '';
  const style = attr(styleTag, 'w:val');
  const isList = /<w:numPr>/.test(pPr) || /list/i.test(style);
  const heading = /^Heading\s*([1-6])$/i.exec(style) || /^Heading([1-6])$/i.exec(style);
  const runs = parseRuns(pXml);
  const text = runs.map((r) => r.text).join('');
  if (!text.trim()) return null;
  let type = 'p';
  if (heading) type = `h${heading[1]}`;
  else if (/^Title$/i.test(style)) type = 'h1';
  else if (/^Subtitle$/i.test(style)) type = 'h2';
  else if (isList) type = 'li';
  return { type, text, runs };
}

function parseDocumentXml(xml) {
  const blocks = [];
  // Walk top-level body children in order: paragraphs and tables.
  const body = (/<w:body>([\s\S]*?)<\/w:body>/.exec(xml) || [])[1] || xml;
  const tokenRe = /<w:tbl>([\s\S]*?)<\/w:tbl>|<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
  let m;
  while ((m = tokenRe.exec(body))) {
    if (m[1] !== undefined) {
      // Table: each row -> "cell | cell | cell", first row bold
      const rows = [...m[1].matchAll(/<w:tr(?:\s[^>]*)?>([\s\S]*?)<\/w:tr>/g)];
      rows.forEach((rowMatch, rowIdx) => {
        const cells = [...rowMatch[1].matchAll(/<w:tc>([\s\S]*?)<\/w:tc>/g)].map((cell) => {
          const paras = [...cell[1].matchAll(/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g)]
            .map((p) => parseRuns(p[1]).map((r) => r.text).join(''))
            .filter(Boolean);
          return paras.join(' ');
        });
        if (cells.some((c) => c.trim())) {
          const text = cells.join('  |  ');
          blocks.push({ type: 'p', text, runs: [{ text, bold: rowIdx === 0, italic: false }] });
        }
      });
    } else if (m[2] !== undefined) {
      const block = paragraphBlock(m[2]);
      if (block) blocks.push(block);
    }
  }
  return blocks;
}

async function docxToBlocks(bytes) {
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(bytes);
  const docFile = zip.file('word/document.xml');
  if (!docFile) throw new Error('This DOCX file could not be read (missing document.xml).');
  const xml = await docFile.async('string');
  const blocks = parseDocumentXml(xml);
  if (!blocks.length) throw new Error('No readable text found in this Word document.');
  return blocks;
}

module.exports = { parseDocumentXml, parseRuns, docxToBlocks };
