import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const MAX_IMAGE_BYTES = 3 * 1024 * 1024; // 3 MB
const MIN_IMAGE_BYTES = 16;

const FILENAME_ALLOWLIST = /^img-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$/;

export function getUploadsDir(): string {
  const dbPath = process.env.RESTAVO_DB_PATH
    ? path.resolve(process.env.RESTAVO_DB_PATH)
    : path.resolve(process.cwd(), 'data', 'restavo.db');
  return path.resolve(path.dirname(dbPath), 'uploads');
}

function detectImageSignature(buf: Buffer): { ext: 'png' | 'jpg' | 'webp'; mimeType: string } | null {
  if (buf.length < MIN_IMAGE_BYTES) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', mimeType: 'image/png' };
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mimeType: 'image/jpeg' };
  }

  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { ext: 'webp', mimeType: 'image/webp' };
  }

  return null;
}

export function saveUploadedImage(dataBase64Raw: string):
  | { ok: true; url: string; filename: string; mimeType: string; sizeBytes: number }
  | { ok: false; status: number; error: string } {
  const raw = String(dataBase64Raw ?? '').trim();
  if (!raw) {
    return { ok: false, status: 400, error: 'Файл изображения не передан.' };
  }

  // Strip optional data URI prefix (only png/jpeg/jpg/webp allowed)
  const stripped = raw.replace(/^data:image\/(png|jpeg|jpg|webp);base64,/i, '');
  if (!/^[A-Za-z0-9+/=\s]+$/.test(stripped)) {
    return { ok: false, status: 400, error: 'Некорректное кодирование файла. Поддерживаются только PNG, JPG и WebP.' };
  }

  const buffer = Buffer.from(stripped, 'base64');
  if (buffer.length < MIN_IMAGE_BYTES) {
    return { ok: false, status: 400, error: 'Файл повреждён или слишком мал.' };
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    return { ok: false, status: 413, error: 'Размер изображения превышает 3 МБ. Сожмите фото и попробуйте снова.' };
  }

  // Real magic-byte check: strictly rejects SVG, HTML, scripts, and disguised files
  const sig = detectImageSignature(buffer);
  if (!sig) {
    return {
      ok: false,
      status: 400,
      error: 'Поддерживаются только настоящие изображения PNG, JPEG или WebP (SVG и другие форматы запрещены).',
    };
  }

  const baseDir = getUploadsDir();
  fs.mkdirSync(baseDir, { recursive: true });

  const filename = `img-${crypto.randomUUID()}.${sig.ext}`;
  const targetPath = path.resolve(baseDir, filename);

  // Strict directory confinement check
  if (!targetPath.startsWith(baseDir + path.sep)) {
    return { ok: false, status: 400, error: 'Недопустимый путь сохранения файла.' };
  }

  fs.writeFileSync(targetPath, buffer, { mode: 0o644 });

  return {
    ok: true,
    url: `/uploads/${filename}`,
    filename,
    mimeType: sig.mimeType,
    sizeBytes: buffer.length,
  };
}

export function resolveUploadedImagePath(
  filenameRaw: string,
): { filePath: string; mimeType: string } | null {
  const filename = String(filenameRaw ?? '').trim();
  if (!FILENAME_ALLOWLIST.test(filename)) {
    return null;
  }

  const baseDir = getUploadsDir();
  const targetPath = path.resolve(baseDir, filename);
  if (!targetPath.startsWith(baseDir + path.sep)) {
    return null;
  }
  if (!fs.existsSync(targetPath)) {
    return null;
  }

  const ext = path.extname(filename).toLowerCase();
  const mimeType =
    ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';

  return { filePath: targetPath, mimeType };
}
