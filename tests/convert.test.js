// Plain-node unit tests: node tests/convert.test.js
'use strict';
const assert = require('assert');
const pure = require('../lib/pure');
const { parseDocumentXml, docxToBlocks } = require('../lib/docx');
const pdf = require('../lib/pdf');
const JSZip = require('jszip');
const extra = require('../lib/extra');
const XLSX = require('xlsx');
const tools = require('../lib/tools');
const { encodeQr } = require('../lib/qr');
const { PDFDocument } = require('pdf-lib');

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


  /* ---- every-conversion coverage (free on-device set) ---- */
  const isPdf = (b) => String.fromCharCode(...b.slice(0, 5)) === '%PDF-';

  await ok('TXT/MD/HTML blocks -> PDF/DOCX/MD/HTML/TXT valid', async () => {
    const mdBlocks = pure.markdownBlocks('# Head\n\nPara **bold**\n\n- item');
    assert.ok(isPdf(await pdf.blocksToPdf(mdBlocks, 'x')));
    assert.ok(pure.markdownToHtml('# H').includes('<h1>H</h1>'));
    assert.strictEqual(pure.blocksToText(mdBlocks).includes('item'), true);
    assert.ok(extra.blocksToMarkdown(mdBlocks).includes('# Head'));
    const docx = await extra.blocksToDocx(mdBlocks, 'x');
    const back = await docxToBlocks(docx); // DOCX writer -> reader roundtrip
    assert.strictEqual(back[0].type, 'h1');
    assert.ok(back.some((b) => b.text.includes('item')));
    const htmlB = pure.htmlBlocks('<h2>T</h2><p>Body</p>');
    assert.ok(isPdf(await pdf.blocksToPdf(htmlB, 'x')));
    assert.ok(extra.blocksToMarkdown(htmlB).includes('## T'));
  });

  await ok('DOCX -> TXT/HTML/MD/PDF', async () => {
    const zip = new JSZip(); zip.file('word/document.xml', fixtureXml);
    const blocks = await docxToBlocks(await zip.generateAsync({ type: 'uint8array' }));
    assert.ok(pure.blocksToText(blocks).includes('Report Title'));
    assert.ok(pure.blocksToHtml(blocks, 'x').includes('<h1>Report Title</h1>'));
    assert.ok(extra.blocksToMarkdown(blocks).includes('# Report Title'));
    assert.ok(isPdf(await pdf.blocksToPdf(blocks, 'x')));
  });

  await ok('PPTX -> blocks -> PDF/TXT/DOCX', async () => {
    const zip = new JSZip();
    zip.file('ppt/slides/slide1.xml', '<p:sld><a:p><a:r><a:t>Quarterly Results</a:t></a:r></a:p><a:p><a:r><a:t>Revenue up 20%</a:t></a:r></a:p></p:sld>');
    zip.file('ppt/slides/slide2.xml', '<p:sld><a:p><a:r><a:t>Thank you</a:t></a:r></a:p></p:sld>');
    const blocks = await extra.pptxToBlocks(await zip.generateAsync({ type: 'uint8array' }));
    assert.ok(blocks.some((b) => b.text === 'Slide 1'));
    assert.ok(blocks.some((b) => b.text.includes('Revenue')));
    assert.ok(isPdf(await pdf.blocksToPdf(blocks, 'deck')));
    assert.ok(pure.blocksToText(blocks).includes('Thank you'));
    assert.ok((await docxToBlocks(await extra.blocksToDocx(blocks, 'deck'))).length >= 3);
  });

  await ok('ODT -> blocks -> PDF/DOCX', async () => {
    const zip = new JSZip();
    zip.file('content.xml', '<office><text:h text:outline-level="1">My Doc</text:h><text:p>Hello odt world</text:p></office>');
    const blocks = await extra.odtToBlocks(await zip.generateAsync({ type: 'uint8array' }));
    assert.strictEqual(blocks[0].type, 'h1');
    assert.ok(isPdf(await pdf.blocksToPdf(blocks, 'x')));
  });

  await ok('EPUB -> blocks in spine order -> PDF/TXT', async () => {
    const zip = new JSZip();
    zip.file('META-INF/container.xml', '<container><rootfile full-path="OEBPS/book.opf"/></container>');
    zip.file('OEBPS/book.opf', '<package><manifest><item id="c1" href="ch1.xhtml"/><item id="c2" href="ch2.xhtml"/></manifest><spine><itemref idref="c2"/><itemref idref="c1"/></spine></package>');
    zip.file('OEBPS/ch1.xhtml', '<html><body><h1>Chapter One</h1><p>First.</p></body></html>');
    zip.file('OEBPS/ch2.xhtml', '<html><body><h1>Chapter Two</h1><p>Second.</p></body></html>');
    const blocks = await extra.epubToBlocks(await zip.generateAsync({ type: 'uint8array' }));
    assert.strictEqual(blocks[0].text, 'Chapter Two'); // spine order honoured
    assert.ok(isPdf(await pdf.blocksToPdf(blocks, 'book')));
  });

  await ok('RTF -> blocks -> PDF/DOCX', async () => {
    const blocks = extra.rtfToBlocks('{\\rtf1\\ansi Hello \\b bold\\b0  world.\\par Second paragraph.}');
    assert.ok(blocks[0].text.includes('Hello'));
    assert.ok(blocks.some((b) => b.text.includes('Second')));
    assert.ok(isPdf(await pdf.blocksToPdf(blocks, 'x')));
  });

  await ok('Legacy DOC/PPT binary text extraction', async () => {
    const text = 'Quarterly sales report for the Lahore office team';
    const bytes = new Uint8Array(text.length * 2 + 64);
    for (let i = 0; i < text.length; i++) bytes[i * 2] = text.charCodeAt(i);
    const blocks = extra.legacyBinaryToBlocks(bytes);
    assert.ok(blocks.some((b) => b.text.includes('Quarterly sales')));
    assert.ok(isPdf(await pdf.blocksToPdf(blocks, 'x')));
  });

  await ok('PDF -> TXT/DOCX text extraction + compress', async () => {
    const src = await pdf.blocksToPdf([
      { type: 'h1', text: 'Invoice 42' },
      { type: 'p', text: 'Total due is five hundred rupees only.' },
    ], 'Invoice');
    const blocks = await extra.pdfToBlocks(src);
    const joined = pure.blocksToText(blocks);
    assert.ok(joined.includes('Invoice 42'), joined);
    assert.ok(joined.includes('five hundred'));
    const docx = await extra.blocksToDocx(blocks, 'Invoice');
    assert.ok((await docxToBlocks(docx)).length >= 1);
    const compressed = await extra.compressPdf(src);
    assert.ok(isPdf(compressed));
    assert.strictEqual((await pdf.pdfInfo(compressed)).pages, 1);
    assert.ok(compressed.length <= src.length);
  });

  await ok('PDF info/split/rotate/extract/merge (catalogue set)', async () => {
    const a = await pdf.textToPdf('Alpha page', 'A');
    const info = await pdf.pdfInfo(a);
    assert.strictEqual(info.pages, 1);
    assert.strictEqual((await pdf.splitPdf(a)).length, 1);
    assert.ok(isPdf(await pdf.rotatePdf(a, 90)));
    assert.ok(isPdf(await pdf.extractPages(a, '1')));
    assert.ok(isPdf(await pdf.mergePdfs([a, a])));
  });

  await ok('XLSX/ODS-style sheet -> CSV/JSON/TXT/HTML/PDF + CSV->XLSX', async () => {
    const ws = XLSX.utils.aoa_to_sheet([['name', 'city'], ['Sara', 'Lahore'], ['Ali', 'Karachi']]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    const bytes = new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
    const read = XLSX.read(bytes, { type: 'array' });
    const rowsTxt = (sh) => XLSX.utils.sheet_to_json(sh, { header: 1, defval: '' }).map((r) => r.map(String).join('\t')).join('\n');
    const sheet = read.Sheets[read.SheetNames[0]];
    assert.ok(XLSX.utils.sheet_to_csv(sheet).includes('Sara,Lahore'));
    assert.strictEqual(XLSX.utils.sheet_to_json(sheet)[0].name, 'Sara');
    assert.ok(rowsTxt(sheet).includes('Karachi')); // engine builds UTF-8 txt (sheet_to_txt is UTF-16LE)
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    assert.ok(pure.rowsToHtmlTable(rows.map((r) => r.map(String)), 'x').includes('<td>Sara</td>'));
    assert.ok(isPdf(await pdf.blocksToPdf(rows.map((r) => ({ type: 'p', text: r.join('  |  ') })), 'x')));
    // CSV -> XLSX -> read back
    const csvRows = pure.parseCsv('a,b\n1,2').map((r) => r.map((c) => (/^-?\d+(\.\d+)?$/.test(c.trim()) ? Number(c) : c)));
    const wb2 = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb2, XLSX.utils.aoa_to_sheet(csvRows), 'Sheet1');
    const back = XLSX.read(new Uint8Array(XLSX.write(wb2, { bookType: 'xlsx', type: 'array' })), { type: 'array' });
    assert.strictEqual(XLSX.utils.sheet_to_json(back.Sheets.Sheet1)[0].a, 1);
    // CSV -> JSON/HTML/PDF
    assert.deepStrictEqual(pure.csvToObjects('a,b\n1,2'), [{ a: '1', b: '2' }]);
    assert.ok(isPdf(await pdf.textToPdf('a | b', 'x')));
  });

  await ok('JSON/XML/YAML conversions roundtrip', () => {
    const data = { user: { name: 'Sara', age: 30, tags: ['a', 'b'] } };
    assert.ok(pure.objectsToCsv([{ a: 1 }]).includes('a'));
    assert.ok(pure.jsonToXml(data).includes('<name>Sara</name>'));
    assert.deepStrictEqual(pure.xmlToJson(pure.jsonToXml(data)), { root: { user: { name: 'Sara', age: '30', tags: ['a', 'b'] } } });
    const yaml = extra.jsonToYaml(data);
    assert.ok(yaml.includes('name: Sara'));
    assert.deepStrictEqual(extra.yamlToJson(yaml), data);
    assert.deepStrictEqual(extra.yamlToJson('name: Ali\nage: 25\n'), { name: 'Ali', age: 25 });
  });

  await ok('Image->PDF embedding (JPG/PNG bytes) + catalogue/outputs consistency', async () => {
    // 1x1 PNG
    const png = pure.base64ToBytes('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=');
    assert.ok(isPdf(await pdf.imageToPdf(png, 'png')));
    const { CATALOGUE, OUTPUTS, SERVER_ONLY_EXTS } = require('../lib/catalogue');
    // every offline catalogue entry must have a real output route
    const route = { merge: 'merge', split: 'split-zip', rotate: 'rotate-pdf', 'extract pages': 'extract-pdf', info: 'info-txt', compress: 'compress-pdf', 'remove bg': 'x', image: 'pdf' };
    for (const t of CATALOGUE.filter((c) => c.status === 'offline' && !c.tool)) {
      const from = t.from.toLowerCase();
      let to = (route[t.to.toLowerCase()] || t.to.toLowerCase());
      if (from === 'image' && to === 'compress-pdf') to = 'compress-jpg';
      if (to === 'merge') continue; // multi-file merge flow, tested above
      if (from === 'image') { assert.ok(OUTPUTS.png.includes(to) || to === 'compress-jpg', `${t.from}->${t.to}`); continue; }
      assert.ok((OUTPUTS[from] || []).includes(to), `no route for ${t.from} -> ${t.to} (${to})`);
    }
    for (const ext of SERVER_ONLY_EXTS) assert.ok(!OUTPUTS[ext], `${ext} must not promise outputs`);
  });


  /* ---- new tools: PDF editor, image helpers, utilities, profile ---- */
  await ok('PDF watermark/page numbers/add text/sign keep pages, valid PDF', async () => {
    const src = await pdf.blocksToPdf([{ type: 'p', text: 'Hello page one' }], 'Doc');
    const two = await pdf.mergePdfs([src, src]);
    for (const out of [
      await tools.watermarkPdf(two, 'CONFIDENTIAL'),
      await tools.pageNumbersPdf(two),
      await tools.addTextPdf(two, 'Approved', { position: 'top' }),
      await tools.signPdf(two, { name: 'Sara Khan', strokes: [[{ x: 0.1, y: 0.8 }, { x: 0.5, y: 0.2 }, { x: 0.9, y: 0.7 }]], date: '17 Dec 2026' }),
    ]) {
      assert.ok(isPdf(out));
      assert.strictEqual((await pdf.pdfInfo(out)).pages, 2);
      assert.ok(out.length > two.length - 200);
    }
    await assert.rejects(() => tools.watermarkPdf(two, '  '));
    await assert.rejects(() => tools.signPdf(two, {}));
  });

  await ok('PDF reorder/delete/rotate pages', async () => {
    const a = await pdf.textToPdf('Alpha', 'A');
    const b = await pdf.textToPdf('Bravo', 'B');
    const c = await pdf.textToPdf('Charlie', 'C');
    const merged = await pdf.mergePdfs([a, b, c]);
    assert.strictEqual((await pdf.pdfInfo(await tools.reorderPages(merged, '3,1'))).pages, 2);
    assert.strictEqual((await pdf.pdfInfo(await tools.deletePages(merged, [2]))).pages, 2);
    await assert.rejects(() => tools.deletePages(merged, [1, 2, 3]));
    const rotated = await tools.rotatePages(merged, [1], 90);
    const doc = await PDFDocument.load(rotated);
    assert.strictEqual(doc.getPage(0).getRotation().angle, 90);
    assert.strictEqual(doc.getPage(1).getRotation().angle, 0);
    assert.deepStrictEqual(tools.parsePageList('1-3,5,8-7'), [1, 2, 3, 5, 8, 7]);
  });

  await ok('PDF form fields list + fill + flatten', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 400]);
    const form = doc.getForm();
    const name = form.createTextField('full_name');
    name.addToPage(page, { x: 50, y: 300, width: 200, height: 24 });
    const agree = form.createCheckBox('agree');
    agree.addToPage(page, { x: 50, y: 260, width: 18, height: 18 });
    const bytes = await doc.save();
    const fields = await tools.getFormFields(bytes);
    assert.deepStrictEqual(fields.map((f) => f.name).sort(), ['agree', 'full_name']);
    const filled = await tools.fillFormFields(bytes, { full_name: 'Sara Khan', agree: 'yes' });
    assert.ok(isPdf(filled));
    assert.strictEqual((await tools.getFormFields(filled)).length, 0); // flattened
    const plain = await pdf.textToPdf('no form', 'x');
    assert.deepStrictEqual(await tools.getFormFields(plain), []);
    await assert.rejects(() => tools.fillFormFields(plain, { a: 'b' }));
  });

  await ok('Image presets/crop/target-KB search/collage layout', async () => {
    assert.ok(tools.IMAGE_PRESETS.some((p) => p.id === 'passport' && p.width === 413));
    assert.ok(tools.IMAGE_PRESETS.some((p) => p.id === 'youtube-thumb' && p.height === 720));
    assert.deepStrictEqual(tools.FAVICON_SIZES, [16, 32, 48, 64, 128, 180, 192, 512]);
    const crop = tools.centreCropRect(2000, 1000, 1080, 1080);
    assert.strictEqual(crop.width, 1000); assert.strictEqual(crop.originX, 500);
    // fake encoder: size grows with quality
    const result = await tools.compressToTarget(async (q) => ({ size: Math.round(20000 + q * 300000) }), 100 * 1024);
    assert.ok(result.underTarget); assert.ok(result.size <= 100 * 1024);
    const impossible = await tools.compressToTarget(async () => ({ size: 500000 }), 50 * 1024);
    assert.strictEqual(impossible.underTarget, false);
    const layout = tools.collageLayout(4);
    assert.strictEqual(layout.cols, 2); assert.strictEqual(layout.cells.length, 4);
  });

  await ok('Utilities: units/currency/password/words/json/base64/colour', () => {
    assert.ok(Math.abs(tools.convertUnit('length', 1, 'mi', 'km') - 1.609344) < 1e-9);
    assert.strictEqual(tools.convertUnit('temperature', 100, 'C', 'F'), 212);
    assert.ok(Math.abs(tools.convertUnit('weight', 1, 'kg', 'lb') - 2.20462) < 1e-4);
    assert.strictEqual(tools.convertCurrency(tools.CURRENCY.rates.PKR, 'PKR', 'USD'), 1);
    assert.ok(tools.CURRENCY.updated); // rates are date-labelled, not live
    let seed = 42; const rng = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const pw = tools.generatePassword({ length: 20, symbols: true }, rng);
    assert.strictEqual(pw.length, 20);
    assert.strictEqual(tools.generatePassword({ length: 12 }, rng).length, 12);
    const wc = tools.wordCount('One two three. Four five!');
    assert.strictEqual(wc.words, 5); assert.strictEqual(wc.sentences, 2);
    assert.strictEqual(tools.formatJson('{"a":1}'), '{\n  "a": 1\n}');
    assert.strictEqual(tools.validateJson('{bad').valid, false);
    assert.strictEqual(tools.base64ToText(tools.textToBase64('héllo ✓')), 'héllo ✓');
    assert.throws(() => tools.base64ToText('!!!not base64!!!'));
    const colour = tools.describeColor('#5B3DF0');
    assert.strictEqual(colour.rgb, 'rgb(91, 61, 240)');
    assert.strictEqual(tools.rgbToHex(...Object.values(tools.hslToRgb(colour.h, colour.s, colour.l))), '#5B3DF0');
  });

  await ok('QR encoder produces structured modules', () => {
    const qr = encodeQr('https://converthive-web.vercel.app');
    assert.strictEqual(qr.modules.length, qr.size);
    assert.ok(qr.modules.every((row) => row.length === qr.size));
    // finder pattern corners
    assert.strictEqual(qr.modules[0][0], true);
    assert.strictEqual(qr.modules[0][qr.size - 1], true);
    assert.strictEqual(qr.modules[qr.size - 1][0], true);
    assert.deepStrictEqual(encodeQr('hello').modules, encodeQr('hello').modules);
  });

  await ok('Profile validation + history export/import roundtrip', () => {
    assert.deepStrictEqual(tools.validateProfile({ name: ' Sara ', email: 'sara@example.com' }),
      { name: 'Sara', email: 'sara@example.com' });
    assert.throws(() => tools.validateProfile({ email: 'not-an-email' }));
    const history = [{ id: '1', name: 'a.pdf', uri: 'file:///a.pdf', size: 10, from: 'a.docx', to: 'pdf', at: '2026-12-17T10:00:00.000Z' }];
    const exported = tools.exportHistory(history, { name: 'Sara', email: '' });
    const imported = tools.importHistory(exported);
    assert.strictEqual(imported.history.length, 1);
    assert.strictEqual(imported.profile.name, 'Sara');
    assert.throws(() => tools.importHistory('{"nope":true}'));
    assert.throws(() => tools.importHistory('not json'));
  });

  console.log(`\nAll ${passed} tests passed.`);
})().catch((e) => { console.error('FAIL:', e); process.exit(1); });
