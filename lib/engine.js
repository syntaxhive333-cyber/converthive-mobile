// ConvertHive mobile conversion engine — 100% on-device for offline tools.
// No network calls in any offline conversion path.
import * as FileSystem from 'expo-file-system/legacy';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import pure from './pure';
import { docxToBlocks } from './docx';
import extra from './extra';
import pdfTools from './pdf';
import { SERVER_ONLY_EXTS } from './catalogue';

const {
  extOf, baseOf, parseCsv, csvToObjects, objectsToCsv, rowsToHtmlTable,
  markdownBlocks, markdownToHtml, htmlBlocks, htmlToText, blocksToText, blocksToHtml,
  jsonToXml, xmlToJson, bytesToBase64, base64ToBytes, textToBytes, bytesToText,
} = pure;
const { blocksToPdf, textToPdf, imageToPdf, mergePdfs, splitPdf, rotatePdf, extractPages, pdfInfo } = pdfTools;

export const OUTPUT_DIR = `${FileSystem.documentDirectory}ConvertHive/`;

export async function ensureOutputDir() {
  const info = await FileSystem.getInfoAsync(OUTPUT_DIR);
  if (!info.exists) await FileSystem.makeDirectoryAsync(OUTPUT_DIR, { intermediates: true });
  return OUTPUT_DIR;
}

async function saveBytes(bytes, name) {
  await ensureOutputDir();
  const safe = name.replace(/[^\w.\- ]+/g, '_');
  const uri = OUTPUT_DIR + safe;
  await FileSystem.writeAsStringAsync(uri, bytesToBase64(bytes), { encoding: FileSystem.EncodingType.Base64 });
  const info = await FileSystem.getInfoAsync(uri);
  return { uri, name: safe, size: info.exists ? info.size : bytes.length };
}
async function saveText(text, name) {
  return saveBytes(textToBytes(text), name);
}
async function readBytes(uri) {
  const b64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
  return base64ToBytes(b64);
}
async function readText(uri) {
  return FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.UTF8 });
}

const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'heic', 'heif'];
const SAVE_FORMAT = { jpg: SaveFormat.JPEG, png: SaveFormat.PNG, webp: SaveFormat.WEBP };

async function convertImage(file, to, options) {
  const actions = [];
  if (options.rotate) actions.push({ rotate: options.rotate });
  if (options.maxWidth) actions.push({ resize: { width: options.maxWidth } });
  try {
    if (to === 'pdf') {
      const jpg = await manipulateAsync(file.uri, actions, { compress: 0.92, format: SaveFormat.JPEG });
      const bytes = await readBytes(jpg.uri);
      return saveBytes(await imageToPdf(bytes, 'jpg'), `${baseOf(file.name)}.pdf`);
    }
    const isCompress = to === 'compress-jpg';
    const outExt = isCompress ? 'jpg' : to;
    const format = SAVE_FORMAT[outExt] || SaveFormat.JPEG;
    const result = await manipulateAsync(file.uri, actions, {
      compress: outExt === 'png' ? 1 : isCompress ? 0.55 : (options.quality !== undefined ? options.quality : 0.9),
      format,
    });
    const bytes = await readBytes(result.uri);
    return saveBytes(bytes, `${baseOf(file.name)}${isCompress ? '-compressed' : ''}.${outExt}`);
  } catch (e) {
    const from = extOf(file.name);
    if (from === 'heic' || from === 'heif') {
      throw new Error('This phone could not decode that HEIC photo. Try converting it to JPG in your gallery app first, then convert here.');
    }
    throw new Error(`Image conversion failed: ${e.message || e}`);
  }
}

async function blocksOut(blocks, file, to) {
  const base = baseOf(file.name);
  if (to === 'txt') return saveText(pure.blocksToText(blocks), `${base}.txt`);
  if (to === 'html') return saveText(blocksToHtml(blocks, base), `${base}.html`);
  if (to === 'md') return saveText(extra.blocksToMarkdown(blocks), `${base}.md`);
  if (to === 'docx') return saveBytes(await extra.blocksToDocx(blocks, base), `${base}.docx`);
  if (to === 'pdf') return saveBytes(await blocksToPdf(blocks, base), `${base}.pdf`);
  throw new Error(`${extOf(file.name).toUpperCase()} to ${String(to).toUpperCase()} is not available yet.`);
}

async function convertDocx(file, to) {
  const bytes = await readBytes(file.uri);
  return blocksOut(await docxToBlocks(bytes), file, to);
}

async function convertPdf(file, to, options) {
  const bytes = await readBytes(file.uri);
  if (to === 'rotate-pdf') return saveBytes(await rotatePdf(bytes, 90), `${baseOf(file.name)}-rotated.pdf`);
  if (to === 'extract-pdf') {
    return saveBytes(await extractPages(bytes, options.pageRange || '1'), `${baseOf(file.name)}-pages.pdf`);
  }
  if (to === 'info-txt') {
    const info = await pdfInfo(bytes);
    const text = `File: ${file.name}\nPages: ${info.pages}\nTitle: ${info.title || '—'}\nAuthor: ${info.author || '—'}\nSize: ${file.size || bytes.length} bytes\n\nChecked offline by ConvertHive.`;
    return saveText(text, `${baseOf(file.name)}-info.txt`);
  }
  if (to === 'txt' || to === 'docx' || to === 'html' || to === 'md') {
    return blocksOut(await extra.pdfToBlocks(bytes), file, to);
  }
  if (to === 'compress-pdf') {
    return saveBytes(await extra.compressPdf(bytes), `${baseOf(file.name)}-compressed.pdf`);
  }
  if (to === 'split-zip') {
    const parts = await splitPdf(bytes);
    const zip = new JSZip();
    parts.forEach((p) => zip.file(`${baseOf(file.name)}-page-${p.page}.pdf`, p.bytes));
    const zipBytes = await zip.generateAsync({ type: 'uint8array' });
    return saveBytes(zipBytes, `${baseOf(file.name)}-split.zip`);
  }
  throw new Error('That PDF conversion is not available on-device yet (coming soon).');
}

export async function mergePdfFiles(files) {
  const all = [];
  for (const f of files) all.push(await readBytes(f.uri));
  return saveBytes(await mergePdfs(all), 'converthive-merged.pdf');
}

async function convertSpreadsheet(file, to) {
  const bytes = await readBytes(file.uri);
  const wb = XLSX.read(bytes, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (to === 'csv') return saveText(XLSX.utils.sheet_to_csv(sheet), `${baseOf(file.name)}.csv`);
  if (to === 'json') {
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
    return saveText(JSON.stringify(rows, null, 2), `${baseOf(file.name)}.json`);
  }
  if (to === 'txt') {
    // sheet_to_txt emits UTF-16LE; build plain UTF-8 text instead
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    return saveText(rows.map((r) => r.map(String).join('\t')).join('\n'), `${baseOf(file.name)}.txt`);
  }
  if (to === 'html') {
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    return saveText(rowsToHtmlTable(rows.map((r) => r.map(String)), baseOf(file.name)), `${baseOf(file.name)}.html`);
  }
  if (to === 'pdf') {
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    const blocks = rows.filter((r) => r.some((c) => String(c).trim() !== ''))
      .map((r, i) => ({ type: 'p', text: r.map(String).join('  |  '), runs: [{ text: r.map(String).join('  |  '), bold: i === 0, italic: false }] }));
    return saveBytes(await blocksToPdf(blocks.length ? blocks : [{ type: 'p', text: '(empty sheet)' }], baseOf(file.name)), `${baseOf(file.name)}.pdf`);
  }
  throw new Error(`Spreadsheet to ${to.toUpperCase()} is not available yet.`);
}

function csvToXlsxBytes(text) {
  const rows = parseCsv(text).map((r) => r.map((c) => (/^-?\d+(\.\d+)?$/.test(c.trim()) ? Number(c) : c)));
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, 'Sheet1');
  return new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
}

// file: {uri, name, size}; returns {uri, name, size}
export async function convertFile(file, to, options = {}) {
  const from = extOf(file.name);
  if (SERVER_ONLY_EXTS.includes(from)) {
    throw new Error('ONLINE_PRO');
  }
  if (IMAGE_EXTS.includes(from)) return convertImage(file, to, options);
  if (from === 'docx') return convertDocx(file, to);
  if (from === 'pdf') return convertPdf(file, to, options);
  if (from === 'xlsx' || from === 'xls' || from === 'ods') return convertSpreadsheet(file, to);
  if (from === 'pptx') return blocksOut(await extra.pptxToBlocks(await readBytes(file.uri)), file, to);
  if (from === 'odt' || from === 'odp') return blocksOut(await extra.odtToBlocks(await readBytes(file.uri)), file, to);
  if (from === 'epub') return blocksOut(await extra.epubToBlocks(await readBytes(file.uri)), file, to);
  if (from === 'doc' || from === 'ppt') return blocksOut(extra.legacyBinaryToBlocks(await readBytes(file.uri)), file, to);

  const text = await readText(file.uri);
  const base = baseOf(file.name);

  if (from === 'rtf') return blocksOut(extra.rtfToBlocks(text), file, to);
  if (from === 'yaml' || from === 'yml') {
    const data = extra.yamlToJson(text);
    if (to === 'json' || to === 'txt') return saveText(JSON.stringify(data, null, 2), `${base}.${to}`);
  }

  if (from === 'txt') {
    if (to === 'pdf') return saveBytes(await textToPdf(text, base), `${base}.pdf`);
    if (to === 'html') return saveText(markdownToHtml(text, base), `${base}.html`);
    if (to === 'md') return saveText(text, `${base}.md`);
    if (to === 'docx') return blocksOut([{ type: 'p', text }], file, 'docx');
  }
  if (from === 'md' || from === 'markdown') {
    if (to === 'html') return saveText(markdownToHtml(text, base), `${base}.html`);
    if (to === 'txt') return saveText(blocksToText(markdownBlocks(text)), `${base}.txt`);
    if (to === 'pdf') return saveBytes(await blocksToPdf(markdownBlocks(text), base), `${base}.pdf`);
    if (to === 'docx') return blocksOut(markdownBlocks(text), file, 'docx');
  }
  if (from === 'html' || from === 'htm') {
    if (to === 'txt') return saveText(htmlToText(text), `${base}.txt`);
    if (to === 'md') return saveText(extra.blocksToMarkdown(htmlBlocks(text)), `${base}.md`);
    if (to === 'pdf') return saveBytes(await blocksToPdf(htmlBlocks(text), base), `${base}.pdf`);
    if (to === 'docx') return blocksOut(htmlBlocks(text), file, 'docx');
  }
  if (from === 'csv') {
    if (to === 'json') return saveText(JSON.stringify(csvToObjects(text), null, 2), `${base}.json`);
    if (to === 'xlsx') return saveBytes(csvToXlsxBytes(text), `${base}.xlsx`);
    if (to === 'html') return saveText(rowsToHtmlTable(parseCsv(text), base), `${base}.html`);
    if (to === 'pdf') {
      const blocks = parseCsv(text).map((r, i) => ({ type: 'p', text: r.join('  |  '), runs: [{ text: r.join('  |  '), bold: i === 0, italic: false }] }));
      return saveBytes(await blocksToPdf(blocks, base), `${base}.pdf`);
    }
  }
  if (from === 'json') {
    const data = JSON.parse(text);
    if (to === 'csv') return saveText(objectsToCsv(data), `${base}.csv`);
    if (to === 'xml') return saveText(jsonToXml(data), `${base}.xml`);
    if (to === 'txt') return saveText(JSON.stringify(data, null, 2), `${base}.txt`);
    if (to === 'yaml') return saveText(extra.jsonToYaml(data), `${base}.yaml`);
  }
  if (from === 'xml') {
    if (to === 'json') return saveText(JSON.stringify(xmlToJson(text), null, 2), `${base}.json`);
    if (to === 'yaml') return saveText(extra.jsonToYaml(xmlToJson(text)), `${base}.yaml`);
    if (to === 'txt') return saveText(htmlToText(text), `${base}.txt`);
  }
  throw new Error(`${from.toUpperCase() || 'This format'} to ${String(to).toUpperCase()} is not available on-device yet (coming soon). Every available tool is free.`);
}

export async function zipResults(results) {
  const zip = new JSZip();
  const used = new Set();
  for (const r of results) {
    let name = r.name; let n = 2;
    while (used.has(name)) { name = `${baseOf(r.name)}-${n}.${extOf(r.name)}`; n++; }
    used.add(name);
    zip.file(name, await readBytes(r.uri));
  }
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return saveBytes(bytes, 'converthive-results.zip');
}

// Formats that cannot run on-device yet — honest status, never faked,
// never paywalled. Everything that can run on-device is free above.
export async function requestOnlinePro(file, to, isOnline) {
  return {
    ok: false,
    message: 'This format cannot be converted on-device yet (coming soon). Every available ConvertHive tool is free — pick another format or file.',
  };
}

export { extOf, baseOf };
export const formatSize = pure.formatSize;
