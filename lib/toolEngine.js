// ConvertHive tool file operations — on-device only, OTA-safe JS.
// Uses existing native modules only (expo-file-system, expo-image-manipulator).
import * as FileSystem from 'expo-file-system/legacy';
import { manipulateAsync, SaveFormat, FlipType } from 'expo-image-manipulator';
import JSZip from 'jszip';
import { PDFDocument, rgb } from 'pdf-lib';
import pure from './pure';
import tools from './tools';
import { ensureOutputDir, OUTPUT_DIR, extOf, baseOf } from './engine';

const { bytesToBase64, base64ToBytes, textToBytes } = pure;

async function saveBytes(bytes, name) {
  await ensureOutputDir();
  const safe = name.replace(/[^\w.\- ]+/g, '_');
  const uri = OUTPUT_DIR + safe;
  await FileSystem.writeAsStringAsync(uri, bytesToBase64(bytes), { encoding: FileSystem.EncodingType.Base64 });
  const info = await FileSystem.getInfoAsync(uri);
  return { uri, name: safe, size: info.exists ? info.size : bytes.length };
}
const saveText = (text, name) => saveBytes(textToBytes(text), name);
async function readBytes(uri) {
  const b64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
  return base64ToBytes(b64);
}
async function fileSize(uri) {
  const info = await FileSystem.getInfoAsync(uri);
  return info.exists ? info.size : 0;
}

/* ---------- PDF editor tools ---------- */
// kind: watermark | pagenumbers | addtext | reorder | delete | rotate |
//       sign | fillform ; params per kind (see lib/tools.js)
export async function runPdfTool(file, kind, params = {}) {
  const bytes = await readBytes(file.uri);
  const base = baseOf(file.name);
  let out; let suffix;
  if (kind === 'watermark') { out = await tools.watermarkPdf(bytes, params.text); suffix = 'watermarked'; }
  else if (kind === 'pagenumbers') { out = await tools.pageNumbersPdf(bytes, params); suffix = 'numbered'; }
  else if (kind === 'addtext') { out = await tools.addTextPdf(bytes, params.text, params); suffix = 'edited'; }
  else if (kind === 'reorder') { out = await tools.reorderPages(bytes, params.order); suffix = 'reordered'; }
  else if (kind === 'delete') { out = await tools.deletePages(bytes, tools.parsePageList(params.pages)); suffix = 'trimmed'; }
  else if (kind === 'rotate') {
    out = await tools.rotatePages(bytes, params.pages ? tools.parsePageList(params.pages) : 'all', params.angle || 90);
    suffix = 'rotated';
  } else if (kind === 'sign') { out = await tools.signPdf(bytes, params); suffix = 'signed'; }
  else if (kind === 'fillform') { out = await tools.fillFormFields(bytes, params.values); suffix = 'filled'; }
  else throw new Error(`Unknown PDF tool: ${kind}`);
  return saveBytes(out, `${base}-${suffix}.pdf`);
}

export async function readFormFields(file) {
  return tools.getFormFields(await readBytes(file.uri));
}

export async function readPdfPageCount(file) {
  const doc = await PDFDocument.load(await readBytes(file.uri), { ignoreEncryption: true });
  return doc.getPageCount();
}

/* ---------- Image tools ---------- */

async function sourceDims(uri) {
  const probe = await manipulateAsync(uri, [], { format: SaveFormat.JPEG, compress: 0.9 });
  return { width: probe.width, height: probe.height };
}

// Resize to an exact preset (centre-crop to aspect, then resize).
export async function imagePreset(file, preset) {
  const dims = await sourceDims(file.uri);
  const crop = tools.centreCropRect(dims.width, dims.height, preset.width, preset.height);
  const actions = [];
  if (crop) actions.push({ crop });
  actions.push({ resize: { width: preset.width, height: preset.height } });
  const result = await manipulateAsync(file.uri, actions, { compress: 0.92, format: SaveFormat.JPEG });
  return saveBytes(await readBytes(result.uri), `${baseOf(file.name)}-${preset.id}-${preset.width}x${preset.height}.jpg`);
}

// Compress JPEG to at most targetKB (quality binary search). If even the
// lowest quality is too big, also shrink dimensions and retry once.
export async function imageCompressToTarget(file, targetKB) {
  const targetBytes = Math.max(5, Number(targetKB) || 100) * 1024;
  const encode = (actions) => async (quality) => {
    const r = await manipulateAsync(file.uri, actions, { compress: quality, format: SaveFormat.JPEG });
    return { uri: r.uri, size: await fileSize(r.uri), width: r.width, height: r.height };
  };
  let result = await tools.compressToTarget(encode([]), targetBytes);
  if (!result.underTarget) {
    const dims = await sourceDims(file.uri);
    const scale = Math.sqrt(targetBytes / Math.max(result.size, 1)) * 0.9;
    const width = Math.max(320, Math.round(dims.width * scale));
    result = await tools.compressToTarget(encode([{ resize: { width } }]), targetBytes);
  }
  const saved = await saveBytes(await readBytes(result.uri), `${baseOf(file.name)}-under-${Math.round(targetBytes / 1024)}kb.jpg`);
  return { ...saved, achievedKB: Math.round(saved.size / 1024), underTarget: saved.size <= targetBytes };
}

export async function imageFlipRotate(file, { flip, rotate } = {}) {
  const actions = [];
  if (flip === 'horizontal') actions.push({ flip: FlipType.Horizontal });
  if (flip === 'vertical') actions.push({ flip: FlipType.Vertical });
  if (rotate) actions.push({ rotate });
  if (!actions.length) throw new Error('Choose flip or rotate first.');
  const result = await manipulateAsync(file.uri, actions, { compress: 0.95, format: SaveFormat.JPEG });
  return saveBytes(await readBytes(result.uri), `${baseOf(file.name)}-edited.jpg`);
}

// Favicon pack: PNG at every standard size, zipped (ICO needs a native
// encoder — PNG sizes are what browsers/PWAs actually request).
export async function imageFaviconPack(file) {
  const dims = await sourceDims(file.uri);
  const crop = tools.centreCropRect(dims.width, dims.height, 1, 1);
  const zip = new JSZip();
  for (const size of tools.FAVICON_SIZES) {
    const actions = [];
    if (crop) actions.push({ crop });
    actions.push({ resize: { width: size, height: size } });
    // eslint-disable-next-line no-await-in-loop
    const r = await manipulateAsync(file.uri, actions, { compress: 1, format: SaveFormat.PNG });
    // eslint-disable-next-line no-await-in-loop
    zip.file(`favicon-${size}x${size}.png`, await readBytes(r.uri));
  }
  zip.file('README.txt', 'ConvertHive favicon pack — PNG icons for web, PWA and app use.\nUse favicon-32x32.png as the browser tab icon, 180 for Apple touch, 192/512 for PWA install.\n');
  return saveBytes(await zip.generateAsync({ type: 'uint8array' }), `${baseOf(file.name)}-favicon-pack.zip`);
}

// Collage: grid of images on one PDF page (no canvas on-device, so the
// collage is a print-ready PDF — honestly labelled in the UI).
export async function imageCollagePdf(files) {
  if (!files.length) throw new Error('Pick at least two images for a collage.');
  const doc = await PDFDocument.create();
  doc.setTitle('ConvertHive collage');
  const page = doc.addPage([595.28, 841.89]);
  const { cells } = tools.collageLayout(files.length);
  for (let i = 0; i < files.length; i++) {
    // Normalise each image to JPEG so pdf-lib can embed it.
    // eslint-disable-next-line no-await-in-loop
    const jpg = await manipulateAsync(files[i].uri, [{ resize: { width: 900 } }], { compress: 0.88, format: SaveFormat.JPEG });
    // eslint-disable-next-line no-await-in-loop
    const img = await doc.embedJpg(await readBytes(jpg.uri));
    const cell = cells[i];
    const scale = Math.min(cell.width / img.width, cell.height / img.height);
    const w = img.width * scale; const h = img.height * scale;
    page.drawRectangle({ x: cell.x, y: cell.y, width: cell.width, height: cell.height, color: rgb(0.93, 0.94, 0.96) });
    page.drawImage(img, {
      x: cell.x + (cell.width - w) / 2, y: cell.y + (cell.height - h) / 2,
      width: w, height: h,
    });
  }
  return saveBytes(await doc.save(), 'converthive-collage.pdf');
}

/* ---------- QR save (SVG + PDF; PNG needs a canvas encoder) ---------- */

export function qrToSvg(qr, modulePx = 12, quiet = 4) {
  const size = (qr.size + quiet * 2) * modulePx;
  let rects = '';
  qr.modules.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) rects += `<rect x="${(x + quiet) * modulePx}" y="${(y + quiet) * modulePx}" width="${modulePx}" height="${modulePx}"/>`;
  }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><rect width="100%" height="100%" fill="#ffffff"/><g fill="#12141D">${rects}</g></svg>`;
}

export async function saveQr(qr, format) {
  if (format === 'svg') return saveText(qrToSvg(qr), 'converthive-qr.svg');
  const doc = await PDFDocument.create();
  const page = doc.addPage([420, 420]);
  const quiet = 4; const total = qr.size + quiet * 2;
  const cell = 420 / total;
  qr.modules.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) {
      page.drawRectangle({
        x: (x + quiet) * cell, y: 420 - (y + quiet + 1) * cell,
        width: cell, height: cell, color: rgb(0.07, 0.08, 0.11),
      });
    }
  }));
  return saveBytes(await doc.save(), 'converthive-qr.pdf');
}

export { saveText, saveBytes, readBytes };
export const toolExtOf = extOf;
