// Plain-node unit tests: node tests/convert.test.js
'use strict';
const assert = require('assert');
const pure = require('../lib/pure');
const { parseDocumentXml, docxToBlocks } = require('../lib/docx');
const pdf = require('../lib/pdf');
const JSZip = require('jszip');

let passed = 0;
function ok(name, fn) {
  return Promise.resolve().then(fn).then(() => { passed++; console.log(`ok - ${name}`); });
}

(async () => {
  await ok('CSV -> objects -> CSV roundtrip with quotes', () => {
    const csv = 'name,note\n"Ali, A.","said ""hi"""\nSara,plain';
    const objs = pure.csvToObjects(csv);
    assert.deepStrictEqual(objs, [
      { name: 'Ali, A.', note: 'said "hi"' },
      { name: 'Sara', note: 'plain' },
    ]);
    const back = pure.objectsToCsv(objs);
    assert.deepStrictEqual(pure.csvToObjects(back), objs);
  });

  await ok('Markdown -> HTML keeps headings/bold/list', () => {
    const html = pure.markdownToHtml('# Title\n\nHello **world**\n\n- one\n- two');
    assert.ok(html.includes('<h1>Title</h1>'));
    assert.ok(html.includes('<strong>world</strong>'));
    assert.ok(html.includes('<li>one</li>'));
  });

  await ok('HTML -> text strips tags, keeps structure', () => {
    const text = pure.htmlToText('<h1>Head</h1><p>Para &amp; more</p><ul><li>Item</li></ul><script>evil()</script>');
    assert.ok(text.includes('Head'));
    assert.ok(text.includes('Para & more'));
    assert.ok(text.includes('• Item'));
    assert.ok(!text.includes('evil'));
  });

  await ok('JSON <-> XML', () => {
    const xml = pure.jsonToXml({ user: { name: 'Sara', age: 30 } });
    const back = pure.xmlToJson(xml);
    assert.deepStrictEqual(back, { root: { user: { name: 'Sara', age: '30' } } });
  });

  await ok('base64 + utf8 roundtrip', () => {
    const bytes = pure.textToBytes('ConvertHive — offline ✓');
    assert.strictEqual(pure.bytesToText(bytes), 'ConvertHive — offline ✓');
    assert.deepStrictEqual(pure.base64ToBytes(pure.bytesToBase64(bytes)), bytes);
  });

  const fixtureXml = `<?xml version="1.0"?><w:document xmlns:w="x"><w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Report Title</w:t></w:r></w:p>
    <w:p><w:r><w:t xml:space="preserve">Normal </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>bold</w:t></w:r><w:r><w:t xml:space="preserve"> and </w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>italic</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>First item</w:t></w:r></w:p>
    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Name</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>City</w:t></w:r></w:p></w:tc></w:tr>
    <w:tr><w:tc><w:p><w:r><w:t>Sara</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Lahore</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
  </w:body></w:document>`;

  await ok('DOCX XML parsing preserves heading/bold/italic/list/table', () => {
    const blocks = parseDocumentXml(fixtureXml);
    assert.strictEqual(blocks[0].type, 'h1');
    assert.strictEqual(blocks[0].text, 'Report Title');
    assert.ok(blocks[1].runs.some((r) => r.text === 'bold' && r.bold));
    assert.ok(blocks[1].runs.some((r) => r.text === 'italic' && r.italic));
    assert.strictEqual(blocks[2].type, 'li');
    assert.strictEqual(blocks[3].text, 'Name  |  City');
    assert.strictEqual(blocks[4].text, 'Sara  |  Lahore');
  });

  await ok('DOCX zip -> blocks (real .docx container)', async () => {
    const zip = new JSZip();
    zip.file('word/document.xml', fixtureXml);
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const blocks = await docxToBlocks(bytes);
    assert.strictEqual(blocks.length, 5);
  });

  await ok('Blocks -> PDF produces valid PDF bytes', async () => {
    const blocks = parseDocumentXml(fixtureXml);
    const bytes = await pdf.blocksToPdf(blocks, 'Report');
    assert.strictEqual(String.fromCharCode(...bytes.slice(0, 5)), '%PDF-');
    const info = await pdf.pdfInfo(bytes);
    assert.strictEqual(info.pages, 1);
    assert.strictEqual(info.title, 'Report');
  });

  await ok('PDF merge/split/extract/rotate page counts', async () => {
    const a = await pdf.textToPdf('Page A content', 'A');
    const b = await pdf.blocksToPdf([
      { type: 'h1', text: 'Doc B' },
      { type: 'p', text: 'x '.repeat(3000) }, // forces multiple pages
    ], 'B');
    const infoB = await pdf.pdfInfo(b);
    assert.ok(infoB.pages >= 2, `expected multi-page, got ${infoB.pages}`);

    const merged = await pdf.mergePdfs([a, b]);
    assert.strictEqual((await pdf.pdfInfo(merged)).pages, 1 + infoB.pages);

    const parts = await pdf.splitPdf(merged);
    assert.strictEqual(parts.length, 1 + infoB.pages);
    for (const part of parts) assert.strictEqual((await pdf.pdfInfo(part.bytes)).pages, 1);

    const extracted = await pdf.extractPages(merged, '1,3');
    assert.strictEqual((await pdf.pdfInfo(extracted)).pages, 2);

    const rotated = await pdf.rotatePdf(a, 90);
    assert.strictEqual((await pdf.pdfInfo(rotated)).pages, 1);
  });

  console.log(`\nAll ${passed} tests passed.`);
})().catch((e) => { console.error('FAIL:', e); process.exit(1); });
