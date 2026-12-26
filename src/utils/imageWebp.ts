/**
 * Converts a user-selected raster image (PNG/JPEG/WebP) to compressed WebP
 * directly in the browser via Canvas (preserving alpha transparency and capping
 * huge 4K uploads to `maxSide` px). Falls back to original DataURL if WebP
 * encoding is unavailable.
 */
export async function convertFileToWebpDataUrl(
  file: File,
  maxSide = 1600,
  quality = 0.84,
): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Не удалось прочитать файл'));
    };
    reader.onerror = () => reject(new Error('Ошибка чтения файла с диска'));
    reader.readAsDataURL(file);
  });

  // Skip non-raster or SVG files
  if (file.type === 'image/svg+xml' || typeof document === 'undefined') {
    return rawDataUrl;
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Не удалось декодировать изображение'));
      el.src = rawDataUrl;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) return rawDataUrl;

    let targetW = srcW;
    let targetH = srcH;
    if (srcW > maxSide || srcH > maxSide) {
      const ratio = Math.min(maxSide / srcW, maxSide / srcH);
      targetW = Math.max(1, Math.round(srcW * ratio));
      targetH = Math.max(1, Math.round(srcH * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return rawDataUrl;

    ctx.clearRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const webpUrl = canvas.toDataURL('image/webp', quality);
    if (webpUrl.startsWith('data:image/webp')) {
      // Keep WebP if it's smaller or if original wasn't already WebP
      if (file.type !== 'image/webp' || webpUrl.length < rawDataUrl.length) {
        return webpUrl;
      }
    }
    return rawDataUrl;
  } catch {
    return rawDataUrl;
  }
}
