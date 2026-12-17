// ConvertHive mobile catalogue — every tool is FREE for all users.
// status: 'offline' = runs 100% on-device, no internet needed.
//         'online'  = cannot run on-device yet (needs a server/native engine);
//                     honestly labelled "Coming soon", never faked.

export const CATEGORIES = ['All', 'Documents', 'PDF Tools', 'Images', 'Excel & Data', 'Audio & Video', 'AI & OCR'];

export const CATALOGUE = [
  { from: 'DOCX', to: 'PDF', category: 'Documents', status: 'offline', note: 'Word to PDF — headings, bold, lists, tables kept' },
  { from: 'DOCX', to: 'TXT', category: 'Documents', status: 'offline', note: 'Extract plain text from Word' },
  { from: 'DOCX', to: 'HTML', category: 'Documents', status: 'offline', note: 'Word to web page markup' },
  { from: 'TXT', to: 'PDF', category: 'Documents', status: 'offline', note: 'Plain text to PDF' },
  { from: 'MD', to: 'PDF', category: 'Documents', status: 'offline', note: 'Markdown to styled PDF' },
  { from: 'MD', to: 'HTML', category: 'Documents', status: 'offline', note: 'Markdown to HTML' },
  { from: 'HTML', to: 'TXT', category: 'Documents', status: 'offline', note: 'Strip markup to plain text' },
  { from: 'HTML', to: 'PDF', category: 'Documents', status: 'offline', note: 'Web page file to PDF' },
  { from: 'DOC', to: 'PDF', category: 'Documents', status: 'offline', note: 'Legacy Word text extracted to PDF' },
  { from: 'DOCX', to: 'MD', category: 'Documents', status: 'offline', note: 'Word to Markdown' },
  { from: 'TXT', to: 'DOCX', category: 'Documents', status: 'offline', note: 'Plain text to Word document' },
  { from: 'MD', to: 'DOCX', category: 'Documents', status: 'offline', note: 'Markdown to Word document' },
  { from: 'HTML', to: 'DOCX', category: 'Documents', status: 'offline', note: 'Web page file to Word' },
  { from: 'PPTX', to: 'PDF', category: 'Documents', status: 'offline', note: 'Slides text to PDF, slide by slide' },
  { from: 'PPTX', to: 'TXT', category: 'Documents', status: 'offline', note: 'Extract slide text' },
  { from: 'PPTX', to: 'DOCX', category: 'Documents', status: 'offline', note: 'Slides to Word document' },
  { from: 'ODT', to: 'PDF', category: 'Documents', status: 'offline', note: 'OpenDocument to PDF' },
  { from: 'ODT', to: 'DOCX', category: 'Documents', status: 'offline', note: 'OpenDocument to Word' },
  { from: 'RTF', to: 'PDF', category: 'Documents', status: 'offline', note: 'Rich Text to PDF' },
  { from: 'RTF', to: 'DOCX', category: 'Documents', status: 'offline', note: 'Rich Text to Word' },
  { from: 'EPUB', to: 'PDF', category: 'Documents', status: 'offline', note: 'Ebook to PDF' },
  { from: 'EPUB', to: 'TXT', category: 'Documents', status: 'offline', note: 'Ebook to plain text' },
  { from: 'EPUB', to: 'DOCX', category: 'Documents', status: 'offline', note: 'Ebook to Word' },

  { from: 'PDF', to: 'Merge', category: 'PDF Tools', status: 'offline', note: 'Combine several PDFs into one' },
  { from: 'PDF', to: 'Split', category: 'PDF Tools', status: 'offline', note: 'Split into one PDF per page (ZIP)' },
  { from: 'PDF', to: 'Rotate', category: 'PDF Tools', status: 'offline', note: 'Rotate every page 90°' },
  { from: 'PDF', to: 'Extract pages', category: 'PDF Tools', status: 'offline', note: 'Keep only pages you choose' },
  { from: 'PDF', to: 'Info', category: 'PDF Tools', status: 'offline', note: 'Page count, title, author' },
  { from: 'PDF', to: 'DOCX', category: 'PDF Tools', status: 'offline', note: 'Extract PDF text into editable Word' },
  { from: 'PDF', to: 'TXT', category: 'PDF Tools', status: 'offline', note: 'Extract text from every page' },
  { from: 'PDF', to: 'Compress', category: 'PDF Tools', status: 'offline', note: 'Shrink PDF file size on-device' },
  { from: 'PDF', to: 'JPG', category: 'PDF Tools', status: 'online', note: 'Render pages as images (coming soon)' },

  { from: 'PNG', to: 'JPG', category: 'Images', status: 'offline', note: 'Quality + resize + rotate controls' },
  { from: 'JPG', to: 'PNG', category: 'Images', status: 'offline', note: 'Lossless PNG output' },
  { from: 'PNG', to: 'WebP', category: 'Images', status: 'offline', note: 'Smaller web images' },
  { from: 'WebP', to: 'JPG', category: 'Images', status: 'offline', note: 'WebP back to JPG' },
  { from: 'Image', to: 'PDF', category: 'Images', status: 'offline', note: 'Any image into a PDF page' },
  { from: 'Image', to: 'Compress', category: 'Images', status: 'offline', note: 'Shrink image file size' },
  { from: 'HEIC', to: 'JPG', category: 'Images', status: 'offline', note: 'iPhone photos to JPG (device decoder)' },
  { from: 'HEIC', to: 'PNG', category: 'Images', status: 'offline', note: 'iPhone photos to PNG' },
  { from: 'SVG', to: 'PNG', category: 'Images', status: 'online', note: 'Vector to raster (coming soon)' },
  { from: 'Image', to: 'Remove BG', category: 'Images', status: 'online', note: 'AI background removal (coming soon)' },

  { from: 'XLSX', to: 'CSV', category: 'Excel & Data', status: 'offline', note: 'First sheet to CSV' },
  { from: 'XLSX', to: 'JSON', category: 'Excel & Data', status: 'offline', note: 'Sheet rows as JSON' },
  { from: 'CSV', to: 'JSON', category: 'Excel & Data', status: 'offline', note: 'Rows to JSON objects' },
  { from: 'JSON', to: 'CSV', category: 'Excel & Data', status: 'offline', note: 'Array of objects to CSV' },
  { from: 'CSV', to: 'XLSX', category: 'Excel & Data', status: 'offline', note: 'CSV into an Excel workbook' },
  { from: 'JSON', to: 'XML', category: 'Excel & Data', status: 'offline', note: 'JSON to XML markup' },
  { from: 'XML', to: 'JSON', category: 'Excel & Data', status: 'offline', note: 'XML to JSON objects' },
  { from: 'XLSX', to: 'PDF', category: 'Excel & Data', status: 'offline', note: 'Sheet rows to PDF' },
  { from: 'XLSX', to: 'HTML', category: 'Excel & Data', status: 'offline', note: 'Sheet as HTML table' },
  { from: 'JSON', to: 'YAML', category: 'Excel & Data', status: 'offline', note: 'JSON to YAML' },
  { from: 'YAML', to: 'JSON', category: 'Excel & Data', status: 'offline', note: 'YAML to JSON' },

  { from: 'MP4', to: 'MP3', category: 'Audio & Video', status: 'online', note: 'Extract audio from video (coming soon)' },
  { from: 'MOV', to: 'MP4', category: 'Audio & Video', status: 'online', note: 'iPhone video to MP4 (coming soon)' },
  { from: 'WAV', to: 'MP3', category: 'Audio & Video', status: 'online', note: 'Audio compression (coming soon)' },

  { from: 'Scan', to: 'Word (OCR)', category: 'AI & OCR', status: 'online', note: 'Scanned page to editable Word (coming soon)' },
  { from: 'Image', to: 'Text (OCR)', category: 'AI & OCR', status: 'online', note: 'Extract text from a photo (coming soon)' },
  { from: 'PDF', to: 'Summary (AI)', category: 'AI & OCR', status: 'online', note: 'AI summary of a document (coming soon)' },
];

// Valid free on-device output formats per input extension.
export const OUTPUTS = {
  png: ['jpg', 'webp', 'png', 'pdf', 'compress-jpg'],
  jpg: ['png', 'webp', 'jpg', 'pdf', 'compress-jpg'],
  jpeg: ['png', 'webp', 'jpg', 'pdf', 'compress-jpg'],
  webp: ['jpg', 'png', 'webp', 'pdf', 'compress-jpg'],
  gif: ['png', 'jpg', 'webp', 'pdf'],
  bmp: ['jpg', 'png', 'webp', 'pdf'],
  heic: ['jpg', 'png', 'webp', 'pdf'],
  heif: ['jpg', 'png', 'webp', 'pdf'],
  txt: ['pdf', 'docx', 'html', 'md'],
  md: ['html', 'pdf', 'docx', 'txt'],
  markdown: ['html', 'pdf', 'docx', 'txt'],
  html: ['txt', 'pdf', 'docx', 'md'],
  htm: ['txt', 'pdf', 'docx', 'md'],
  csv: ['json', 'xlsx', 'html', 'pdf'],
  json: ['csv', 'xml', 'yaml', 'txt'],
  yaml: ['json', 'txt'],
  yml: ['json', 'txt'],
  xml: ['json', 'yaml', 'txt'],
  docx: ['pdf', 'txt', 'html', 'md'],
  doc: ['pdf', 'txt', 'docx', 'html'],
  pptx: ['pdf', 'txt', 'docx', 'html'],
  ppt: ['pdf', 'txt', 'docx'],
  odt: ['pdf', 'txt', 'docx', 'html'],
  odp: ['pdf', 'txt', 'docx'],
  rtf: ['pdf', 'txt', 'docx', 'html'],
  epub: ['pdf', 'txt', 'docx', 'html'],
  pdf: ['docx', 'txt', 'compress-pdf', 'split-zip', 'rotate-pdf', 'extract-pdf', 'info-txt'],
  xlsx: ['csv', 'json', 'pdf', 'html', 'txt'],
  xls: ['csv', 'json', 'pdf', 'html', 'txt'],
  ods: ['csv', 'json', 'pdf', 'html', 'txt'],
};

export const OUTPUT_LABELS = {
  'split-zip': 'Split pages (ZIP)',
  'rotate-pdf': 'Rotate 90° (PDF)',
  'extract-pdf': 'Extract pages (PDF)',
  'info-txt': 'PDF info (TXT)',
  'compress-pdf': 'Compress (PDF)',
  'compress-jpg': 'Compress (JPG)',
  docx: 'DOCX', yaml: 'YAML',
  jpg: 'JPG', png: 'PNG', webp: 'WebP', pdf: 'PDF', txt: 'TXT',
  html: 'HTML', md: 'Markdown', csv: 'CSV', json: 'JSON', xml: 'XML', xlsx: 'XLSX',
};

// Formats that genuinely cannot be converted on-device with JS-only code
// (no native decoder/renderer/encoder in the installed build). These are
// honestly labelled "Coming soon" — never faked, never paywalled.
export const SERVER_ONLY_EXTS = [
  'svg', 'tif', 'tiff', 'ico', 'avif', 'mobi',
  'mp3', 'wav', 'm4a', 'ogg', 'mp4', 'mov', 'webm', 'avi', 'mkv',
];
