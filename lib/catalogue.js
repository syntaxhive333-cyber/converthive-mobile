// ConvertHive mobile catalogue.
// status: 'offline' = runs 100% on-device, no internet needed.
//         'online'  = Pro server engine (needs internet, coming in backend phase).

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
  { from: 'DOC', to: 'PDF', category: 'Documents', status: 'online', note: 'Legacy Word — exact layout engine' },
  { from: 'PPTX', to: 'PDF', category: 'Documents', status: 'online', note: 'PowerPoint to PDF — exact layout engine' },
  { from: 'ODT', to: 'PDF', category: 'Documents', status: 'online', note: 'OpenDocument to PDF' },
  { from: 'EPUB', to: 'PDF', category: 'Documents', status: 'online', note: 'Ebook to PDF' },

  { from: 'PDF', to: 'Merge', category: 'PDF Tools', status: 'offline', note: 'Combine several PDFs into one' },
  { from: 'PDF', to: 'Split', category: 'PDF Tools', status: 'offline', note: 'Split into one PDF per page (ZIP)' },
  { from: 'PDF', to: 'Rotate', category: 'PDF Tools', status: 'offline', note: 'Rotate every page 90°' },
  { from: 'PDF', to: 'Extract pages', category: 'PDF Tools', status: 'offline', note: 'Keep only pages you choose' },
  { from: 'PDF', to: 'Info', category: 'PDF Tools', status: 'offline', note: 'Page count, title, author' },
  { from: 'PDF', to: 'DOCX', category: 'PDF Tools', status: 'online', note: 'Editable Word — layout engine' },
  { from: 'PDF', to: 'Compress', category: 'PDF Tools', status: 'online', note: 'Shrink PDF file size' },
  { from: 'PDF', to: 'JPG', category: 'PDF Tools', status: 'online', note: 'Render pages as images' },

  { from: 'PNG', to: 'JPG', category: 'Images', status: 'offline', note: 'Quality + resize + rotate controls' },
  { from: 'JPG', to: 'PNG', category: 'Images', status: 'offline', note: 'Lossless PNG output' },
  { from: 'PNG', to: 'WebP', category: 'Images', status: 'offline', note: 'Smaller web images' },
  { from: 'WebP', to: 'JPG', category: 'Images', status: 'offline', note: 'WebP back to JPG' },
  { from: 'Image', to: 'PDF', category: 'Images', status: 'offline', note: 'Any image into a PDF page' },
  { from: 'Image', to: 'Compress', category: 'Images', status: 'offline', note: 'Shrink image file size' },
  { from: 'HEIC', to: 'JPG', category: 'Images', status: 'online', note: 'iPhone photos to JPG' },
  { from: 'SVG', to: 'PNG', category: 'Images', status: 'online', note: 'Vector to raster' },
  { from: 'Image', to: 'Remove BG', category: 'Images', status: 'online', note: 'AI background removal' },

  { from: 'XLSX', to: 'CSV', category: 'Excel & Data', status: 'offline', note: 'First sheet to CSV' },
  { from: 'XLSX', to: 'JSON', category: 'Excel & Data', status: 'offline', note: 'Sheet rows as JSON' },
  { from: 'CSV', to: 'JSON', category: 'Excel & Data', status: 'offline', note: 'Rows to JSON objects' },
  { from: 'JSON', to: 'CSV', category: 'Excel & Data', status: 'offline', note: 'Array of objects to CSV' },
  { from: 'CSV', to: 'XLSX', category: 'Excel & Data', status: 'offline', note: 'CSV into an Excel workbook' },
  { from: 'JSON', to: 'XML', category: 'Excel & Data', status: 'offline', note: 'JSON to XML markup' },
  { from: 'XML', to: 'JSON', category: 'Excel & Data', status: 'offline', note: 'XML to JSON objects' },
  { from: 'XLSX', to: 'PDF', category: 'Excel & Data', status: 'online', note: 'Excel to PDF — exact layout engine' },

  { from: 'MP4', to: 'MP3', category: 'Audio & Video', status: 'online', note: 'Extract audio from video' },
  { from: 'MOV', to: 'MP4', category: 'Audio & Video', status: 'online', note: 'iPhone video to MP4' },
  { from: 'WAV', to: 'MP3', category: 'Audio & Video', status: 'online', note: 'Audio compression' },

  { from: 'Scan', to: 'Word (OCR)', category: 'AI & OCR', status: 'online', note: 'Scanned page to editable Word' },
  { from: 'Image', to: 'Text (OCR)', category: 'AI & OCR', status: 'online', note: 'Extract text from a photo' },
  { from: 'PDF', to: 'Summary (AI)', category: 'AI & OCR', status: 'online', note: 'AI summary of a document' },
];

// Valid offline output formats per input extension.
export const OUTPUTS = {
  png: ['jpg', 'webp', 'png', 'pdf'],
  jpg: ['png', 'webp', 'jpg', 'pdf'],
  jpeg: ['png', 'webp', 'jpg', 'pdf'],
  webp: ['jpg', 'png', 'webp', 'pdf'],
  gif: ['png', 'jpg', 'webp', 'pdf'],
  bmp: ['jpg', 'png', 'webp', 'pdf'],
  txt: ['pdf', 'html', 'md'],
  md: ['html', 'pdf', 'txt'],
  markdown: ['html', 'pdf', 'txt'],
  html: ['txt', 'pdf', 'md'],
  htm: ['txt', 'pdf', 'md'],
  csv: ['json', 'xlsx', 'html', 'pdf'],
  json: ['csv', 'xml', 'txt'],
  xml: ['json', 'txt'],
  docx: ['pdf', 'txt', 'html'],
  pdf: ['split-zip', 'rotate-pdf', 'extract-pdf', 'info-txt'],
  xlsx: ['csv', 'json', 'txt'],
  xls: ['csv', 'json', 'txt'],
};

export const OUTPUT_LABELS = {
  'split-zip': 'Split pages (ZIP)',
  'rotate-pdf': 'Rotate 90° (PDF)',
  'extract-pdf': 'Extract pages (PDF)',
  'info-txt': 'PDF info (TXT)',
  jpg: 'JPG', png: 'PNG', webp: 'WebP', pdf: 'PDF', txt: 'TXT',
  html: 'HTML', md: 'Markdown', csv: 'CSV', json: 'JSON', xml: 'XML', xlsx: 'XLSX',
};

export const SERVER_ONLY_EXTS = [
  'doc', 'ppt', 'pptx', 'odt', 'rtf', 'epub', 'mobi',
  'heic', 'heif', 'svg', 'tif', 'tiff', 'ico', 'avif',
  'mp3', 'wav', 'm4a', 'ogg', 'mp4', 'mov', 'webm', 'avi', 'mkv',
];
