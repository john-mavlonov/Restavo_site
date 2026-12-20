import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { validateMagicBytesImage } from './core/defenseInDepth.ts';

const MAX_IMAGE_BYTES = 3 * 1024 * 1024; // 3 MB
const MIN_IMAGE_BYTES = 16;

const FILENAME_ALLOWLIST = /^img-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$/;

export function getUploadsDir(): string {
  if (process.env.RESTAVO_UPLOADS_DIR) {
    return path.resolve(process.env.RESTAVO_UPLOADS_DIR);
  }
  const dbPath = process.env.RESTAVO_DB_PATH
    ? path.resolve(process.env.RESTAVO_DB_PATH)
    : path.resolve(process.cwd(), 'data', 'restavo.db');
  return path.resolve(path.dirname(dbPath), 'uploads');
}

export function saveUploadedImage(dataBase64Raw: string):
  | { ok: true; url: string; filename: string; mimeType: string; sizeBytes: number; sha256: string }
  | { ok: false; status: number; error: string } {
  const raw = String(dataBase64Raw ?? '').trim();
  if (!raw) {
    return { ok: false, status: 400, error: 'Файл изображения не передан.' };
  }

  let declaredMime: string | null = null;
  let stripped = raw;
  const dataUriMatch = raw.match(/^data:([^;]+);base64,([\s\S]*)$/i);
  if (dataUriMatch) {
    declaredMime = dataUriMatch[1].trim().toLowerCase();
    stripped = dataUriMatch[2];
    if (!['image/png', 'image/jpeg', 'image/jpg', 'image/webp'].includes(declaredMime)) {
      return {
        ok: false,
        status: 400,
        error: `Недопустимый MIME-тип "${declaredMime}". Поддерживаются только PNG, JPEG и WebP.`,
      };
    }
  }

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

  // ARC-159: Strict magic-bytes + declared MIME mismatch + active SVG/HTML rejection
  const sig = validateMagicBytesImage(buffer, declaredMime);
  if (!sig.ok) {
    return {
      ok: false,
      status: 400,
      error: sig.reason,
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

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  fs.writeFileSync(targetPath, buffer, { mode: 0o644 });

  return {
    ok: true,
    url: `/uploads/${filename}`,
    filename,
    mimeType: sig.mimeType,
    sizeBytes: buffer.length,
    sha256,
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

export function deleteUploadedImageFile(filenameRaw: string): boolean {
  const filename = String(filenameRaw ?? '').trim();
  if (!FILENAME_ALLOWLIST.test(filename)) {
    return false;
  }

  const baseDir = getUploadsDir();
  const targetPath = path.resolve(baseDir, filename);
  if (!targetPath.startsWith(baseDir + path.sep)) {
    return false;
  }
  if (!fs.existsSync(targetPath)) {
    return false;
  }

  fs.unlinkSync(targetPath);
  return true;
}

export interface UploadedDiskFileEntry {
  filename: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  createdAtMs: number;
}

export function listUploadedFilesOnDisk(): UploadedDiskFileEntry[] {
  const baseDir = getUploadsDir();
  if (!fs.existsSync(baseDir)) {
    return [];
  }
  const entries = fs.readdirSync(baseDir);
  const result: UploadedDiskFileEntry[] = [];

  for (const name of entries) {
    if (!FILENAME_ALLOWLIST.test(name)) continue;
    const targetPath = path.resolve(baseDir, name);
    if (!targetPath.startsWith(baseDir + path.sep)) continue;
    try {
      const stat = fs.statSync(targetPath);
      if (!stat.isFile()) continue;
      const ext = path.extname(name).toLowerCase();
      const mimeType =
        ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      const buf = fs.readFileSync(targetPath);
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      result.push({
        filename: name,
        url: `/uploads/${name}`,
        mimeType,
        sizeBytes: stat.size,
        sha256,
        createdAtMs: Math.round(stat.mtimeMs || Date.now()),
      });
    } catch {
      // Skip unreadable files safely
    }
  }

  return result;
}

// ---------------- CHAPTER 25 (ARC-059): S3-COMPATIBLE MEDIA STORAGE ADAPTER ----------------

export interface S3StorageConfig {
  enabled: boolean;
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl: string;
}

export function getMediaStorageConfig(): S3StorageConfig {
  const endpoint = (process.env.S3_ENDPOINT ?? '').trim().replace(/\/+$/, '');
  const bucket = (process.env.S3_BUCKET ?? '').trim();
  const region = (process.env.S3_REGION ?? 'ru-central1').trim();
  const accessKeyId = (process.env.S3_ACCESS_KEY_ID ?? '').trim();
  const secretAccessKey = (process.env.S3_SECRET_ACCESS_KEY ?? '').trim();
  const publicBaseUrl = (process.env.S3_PUBLIC_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const enabled = Boolean(endpoint && bucket && accessKeyId && secretAccessKey);
  return { enabled, endpoint, bucket, region, accessKeyId, secretAccessKey, publicBaseUrl };
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function signS3Request(
  cfg: S3StorageConfig,
  method: 'PUT' | 'DELETE',
  objectKey: string,
  payloadHash: string,
  contentType?: string,
): { url: string; headers: Record<string, string> } {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const parsed = new URL(`${cfg.endpoint}/${cfg.bucket}/${objectKey}`);
  const host = parsed.host;
  const canonicalUri = parsed.pathname;

  const headerPairs: [string, string][] = [
    ['host', host],
    ['x-amz-content-sha256', payloadHash],
    ['x-amz-date', amzDate],
  ];
  if (contentType) {
    headerPairs.push(['content-type', contentType]);
  }
  headerPairs.sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalHeaders = headerPairs.map(([k, v]) => `${k}:${v}\n`).join('');
  const signedHeaders = headerPairs.map(([k]) => k).join(';');
  const canonicalRequest = [method, canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');

  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    crypto.createHash('sha256').update(canonicalRequest, 'utf8').digest('hex'),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, cfg.region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const headers: Record<string, string> = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (contentType) headers['content-type'] = contentType;
  return { url: parsed.toString(), headers };
}

export async function syncUploadedFileToS3IfConfigured(
  filename: string,
  mimeType: string,
): Promise<{ synced: boolean; publicUrl?: string; error?: string }> {
  const cfg = getMediaStorageConfig();
  if (!cfg.enabled) return { synced: false };

  const resolved = resolveUploadedImagePath(filename);
  if (!resolved) return { synced: false, error: 'Файл не найден на диске' };

  const buffer = fs.readFileSync(resolved.filePath);
  const payloadHash = crypto.createHash('sha256').update(buffer).digest('hex');
  const objectKey = `media/${filename}`;
  const signed = signS3Request(cfg, 'PUT', objectKey, payloadHash, mimeType);

  const response = await fetch(signed.url, {
    method: 'PUT',
    headers: signed.headers,
    body: buffer,
  });
  if (!response.ok) {
    return { synced: false, error: `S3 HTTP ${response.status}` };
  }
  const publicUrl = cfg.publicBaseUrl
    ? `${cfg.publicBaseUrl}/${objectKey}`
    : `${cfg.endpoint}/${cfg.bucket}/${objectKey}`;
  return { synced: true, publicUrl };
}
