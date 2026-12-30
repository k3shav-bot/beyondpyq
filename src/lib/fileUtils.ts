import { LIMITS, type ItemCategory } from '../types';

export interface CollectedUploadFile {
  file: File;
  /** Relative folder segments inside the drop/upload root, e.g. ['Contracts', '2026'] */
  folderPath: string[];
}

export const MAX_RECOMMENDED_FOLDER_BYTES = 200 * 1024 * 1024; // 200 MB

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

/** Strictly clamp a string to at most `maxBytes` UTF-8 bytes so Firestore rules `.size()` always passes. */
export function clampUtf8Bytes(input: string, maxBytes: number): string {
  if (!input || maxBytes <= 0) return '';
  if (input.length * 3 <= maxBytes) return input; // fast path
  const encoded = utf8Encoder.encode(input);
  if (encoded.byteLength <= maxBytes) return input;
  // Walk back to avoid splitting a multi-byte UTF-8 sequence
  let end = maxBytes;
  while (end > 0 && (encoded[end] & 0xc0) === 0x80) {
    end -= 1;
  }
  return utf8Decoder.decode(encoded.subarray(0, end));
}

export function generateSafeId(prefix = 'id'): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  const raw = `${prefix}_${random}`.replace(/[^a-zA-Z0-9_-]/g, '');
  return raw.slice(0, LIMITS.ID_MAX);
}

export function slugifyTag(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, LIMITS.TAG_SLUG_MAX);
}

export function getExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  if (idx <= 0 || idx === filename.length - 1) return '';
  return filename.slice(idx + 1).toLowerCase().slice(0, LIMITS.EXT_MAX);
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif', 'heic', 'tif', 'tiff']);
const SHEET_EXTS = new Set(['xls', 'xlsx', 'csv', 'tsv', 'ods', 'numbers']);
const DOC_EXTS = new Set(['doc', 'docx', 'rtf', 'odt', 'pages', 'txt', 'md', 'markdown']);
const SLIDE_EXTS = new Set(['ppt', 'pptx', 'odp', 'key']);
const CODE_EXTS = new Set([
  'js', 'jsx', 'ts', 'tsx', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'cpp', 'h', 'cs',
  'html', 'css', 'scss', 'json', 'yaml', 'yml', 'toml', 'xml', 'sql', 'sh', 'bash', 'env', 'ini', 'graphql', 'prisma',
]);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'wma', 'opus']);
const VIDEO_EXTS = new Set(['mp4', 'mov', 'avi', 'mkv', 'webm', 'm4v', 'wmv', 'flv']);
const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'tgz', 'dmg', 'iso']);

export const TEXT_READABLE_EXTS = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'yaml', 'yml', 'toml', 'xml', 'html', 'css', 'scss',
  'js', 'jsx', 'ts', 'tsx', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'cpp', 'h', 'cs',
  'sql', 'sh', 'bash', 'log', 'ini', 'cfg', 'env', 'svg', 'graphql', 'prisma', 'tex', 'rst',
]);

export function detectCategory(mimeType: string, filename: string): ItemCategory {
  const mime = (mimeType || '').toLowerCase();
  const ext = getExtension(filename);

  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (mime.startsWith('image/') || IMAGE_EXTS.has(ext)) return 'image';
  if (mime.startsWith('audio/') || AUDIO_EXTS.has(ext)) return 'audio';
  if (mime.startsWith('video/') || VIDEO_EXTS.has(ext)) return 'video';
  if (
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime === 'text/csv' ||
    SHEET_EXTS.has(ext)
  ) {
    return 'spreadsheet';
  }
  if (mime.includes('presentation') || mime.includes('powerpoint') || SLIDE_EXTS.has(ext)) {
    return 'presentation';
  }
  if (
    mime.includes('zip') ||
    mime.includes('compressed') ||
    mime.includes('tar') ||
    mime.includes('x-rar') ||
    ARCHIVE_EXTS.has(ext)
  ) {
    return 'archive';
  }
  if (CODE_EXTS.has(ext) || mime === 'application/json' || mime === 'application/xml') {
    return 'code';
  }
  if (
    mime.includes('wordprocessing') ||
    mime.includes('msword') ||
    mime.startsWith('text/') ||
    DOC_EXTS.has(ext)
  ) {
    return 'document';
  }
  return 'other';
}

export function isTextReadableFile(file: File | Blob, filename?: string, mimeType?: string): boolean {
  const name = filename ?? (file instanceof File ? file.name : '');
  const mime = (mimeType ?? file.type ?? '').toLowerCase();
  const ext = getExtension(name);
  if (TEXT_READABLE_EXTS.has(ext)) return true;
  if (mime && (mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml')) {
    return true;
  }
  return false;
}

export function isPdfFile(filename: string, mimeType?: string): boolean {
  const ext = getExtension(filename);
  const mime = (mimeType || '').toLowerCase();
  return ext === 'pdf' || mime === 'application/pdf';
}

export function isDocxFile(filename: string, mimeType?: string): boolean {
  const ext = getExtension(filename);
  const mime = (mimeType || '').toLowerCase();
  return (
    ext === 'docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  );
}

export function isIndexableFile(filename: string, mimeType?: string): boolean {
  const ext = getExtension(filename);
  const mime = (mimeType || '').toLowerCase();
  if (isPdfFile(filename, mime) || isDocxFile(filename, mime)) return true;
  if (TEXT_READABLE_EXTS.has(ext)) return true;
  if (mime && (mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml')) {
    return true;
  }
  return false;
}

let pdfWorkerConfigured = false;

async function extractPdfText(blob: Blob, maxBytes: number): Promise<string> {
  // Guard against gigantic PDFs blocking the main thread during bulk upload
  if (blob.size > 40 * 1024 * 1024) return '';
  try {
    const [pdfjs, workerMod] = await Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]);
    if (!pdfWorkerConfigured) {
      pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
      pdfWorkerConfigured = true;
    }
    const buf = await blob.arrayBuffer();
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buf) });
    const pdf = await loadingTask.promise;
    const pageCap = Math.min(pdf.numPages, 40);
    const chunks: string[] = [];
    let approxBytes = 0;

    for (let p = 1; p <= pageCap; p += 1) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const pageText = tc.items
        .map((it) => ('str' in it ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (pageText) {
        chunks.push(pageText);
        approxBytes += pageText.length + 2;
      }
      if (approxBytes >= maxBytes * 1.2) break;
    }

    await loadingTask.destroy().catch(() => undefined);
    return clampUtf8Bytes(chunks.join('\n\n'), maxBytes);
  } catch (err) {
    console.warn('PDF text extraction skipped:', err);
    return '';
  }
}

async function extractDocxText(blob: Blob, maxBytes: number): Promise<string> {
  if (blob.size > 30 * 1024 * 1024) return '';
  try {
    const mammothMod = await import('mammoth');
    const mammothApi = (mammothMod.default || mammothMod) as {
      extractRawText: (input: { arrayBuffer: ArrayBuffer }) => Promise<{ value: string }>;
    };
    const arrayBuffer = await blob.arrayBuffer();
    const res = await mammothApi.extractRawText({ arrayBuffer });
    const cleaned = (res.value || '').replace(/\n{3,}/g, '\n\n').trim();
    return clampUtf8Bytes(cleaned, maxBytes);
  } catch (err) {
    console.warn('DOCX text extraction skipped:', err);
    return '';
  }
}

export async function extractSearchableText(
  file: File | Blob,
  maxBytes = 40000,
  filename?: string,
  mimeType?: string,
): Promise<string> {
  const name = filename ?? (file instanceof File ? file.name : '');
  const mime = mimeType ?? file.type ?? '';
  const readCap = Math.min(maxBytes, LIMITS.CONTENT_TEXT_MAX - 512);

  if (isPdfFile(name, mime)) {
    return extractPdfText(file, readCap);
  }
  if (isDocxFile(name, mime)) {
    return extractDocxText(file, readCap);
  }
  if (!isTextReadableFile(file, name, mime)) return '';

  try {
    const slice = file.slice(0, readCap);
    const text = await slice.text();
    if (text.includes('\u0000')) return '';
    return clampUtf8Bytes(text, readCap);
  } catch {
    return '';
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, i);
  return `${val >= 100 || i === 0 ? Math.round(val) : val.toFixed(1)} ${units[i]}`;
}

export function formatRelativeDate(date: Date | null): string {
  if (!date) return 'Just now';
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
  }).format(date);
}

export function formatFullDate(date: Date | null): string {
  if (!date) return 'Pending';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function collectFilesFromFileList(list: FileList): CollectedUploadFile[] {
  const result: CollectedUploadFile[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const file = list[i];
    // Ignore macOS junk files during folder upload
    if (file.name === '.DS_Store' || file.name === 'Thumbs.db') continue;
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    if (rel && rel.includes('/')) {
      const parts = rel.split('/').filter(Boolean);
      parts.pop(); // remove filename
      result.push({ file, folderPath: parts });
    } else {
      result.push({ file, folderPath: [] });
    }
  }
  return result;
}

// Recursive FileSystemEntry reader for drag-and-drop folders & nested directories
interface FSEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
}
interface FSFileEntry extends FSEntry {
  file: (cb: (f: File) => void, errCb?: (e: unknown) => void) => void;
}
interface FSDirectoryReader {
  readEntries: (cb: (entries: FSEntry[]) => void, errCb?: (e: unknown) => void) => void;
}
interface FSDirectoryEntry extends FSEntry {
  createReader: () => FSDirectoryReader;
}

function readAllDirectoryEntries(reader: FSDirectoryReader): Promise<FSEntry[]> {
  return new Promise((resolve) => {
    const collected: FSEntry[] = [];
    const readBatch = () => {
      reader.readEntries(
        (batch) => {
          if (!batch.length) {
            resolve(collected);
          } else {
            collected.push(...batch);
            readBatch();
          }
        },
        () => resolve(collected),
      );
    };
    readBatch();
  });
}

async function traverseEntry(
  entry: FSEntry,
  parentPath: string[],
  out: CollectedUploadFile[],
  emptyDirs: string[][],
): Promise<void> {
  if (entry.isFile) {
    if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db') return;
    await new Promise<void>((resolve) => {
      (entry as FSFileEntry).file(
        (file) => {
          out.push({ file, folderPath: parentPath });
          resolve();
        },
        () => resolve(),
      );
    });
  } else if (entry.isDirectory) {
    if (entry.name === '__MACOSX') return;
    const reader = (entry as FSDirectoryEntry).createReader();
    const children = await readAllDirectoryEntries(reader);
    const nextPath = [...parentPath, entry.name];
    if (children.length === 0) {
      emptyDirs.push(nextPath);
      return;
    }
    const before = out.length;
    for (const child of children) {
      await traverseEntry(child, nextPath, out, emptyDirs);
    }
    if (out.length === before && emptyDirs.every((d) => d.join('/') !== nextPath.join('/'))) {
      emptyDirs.push(nextPath);
    }
  }
}

export async function collectFilesFromDataTransfer(
  dataTransfer: DataTransfer,
): Promise<{ files: CollectedUploadFile[]; emptyFolders: string[][] }> {
  const files: CollectedUploadFile[] = [];
  const emptyFolders: string[][] = [];

  const items = dataTransfer.items;
  if (items && items.length > 0) {
    const entries: FSEntry[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i] as DataTransferItem & {
        webkitGetAsEntry?: () => FSEntry | null;
      };
      if (item.kind === 'file' && typeof item.webkitGetAsEntry === 'function') {
        const entry = item.webkitGetAsEntry();
        if (entry) entries.push(entry);
      }
    }

    if (entries.length > 0) {
      for (const entry of entries) {
        await traverseEntry(entry, [], files, emptyFolders);
      }
      return { files, emptyFolders };
    }
  }

  return { files: collectFilesFromFileList(dataTransfer.files), emptyFolders };
}

export function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadTextFile(text: string, filename: string, mime = 'text/plain'): void {
  downloadBlob(new Blob([text], { type: mime }), filename);
}
