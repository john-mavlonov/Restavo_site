import React, { useId, useRef, useState } from 'react';
import { Modal } from '@mantine/core';
import { AppIcon } from '../icons/AppIcon';
import { apiRequest, apiV1 } from '../../api/client';
import type { MediaAssetRecord } from '../../types/domain';

const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export function isSafeImageSrc(value?: string | null): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return (
    trimmed.startsWith('/uploads/') ||
    trimmed.startsWith('/src/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  );
}

interface ImageUploadFieldProps {
  label: string;
  description?: string;
  value?: string;
  onChange: (nextUrl: string) => void;
  previewShape?: 'landscape' | 'square';
  allowClear?: boolean;
  onUploaded?: (url: string) => void;
}

export function ImageUploadField({
  label,
  description,
  value,
  onChange,
  previewShape = 'landscape',
  allowClear = true,
  onUploaded,
}: ImageUploadFieldProps) {
  const inputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryAssets, setLibraryAssets] = useState<MediaAssetRecord[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [librarySearch, setLibrarySearch] = useState('');

  const openLibraryPicker = async () => {
    setLibraryOpen(true);
    setLibraryLoading(true);
    try {
      const res = await apiV1.listMediaAssets();
      setLibraryAssets(res.assets);
    } catch {
      setLibraryAssets([]);
    } finally {
      setLibraryLoading(false);
    }
  };

  const safePreview = isSafeImageSrc(value) ? value : '';

  const processFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);

    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      setError('Поддерживаются только PNG, JPEG и WebP');
      return;
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      setError('Файл слишком большой — максимум 3 МБ');
      return;
    }

    setUploading(true);
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            resolve(reader.result);
          } else {
            reject(new Error('Не удалось прочитать файл'));
          }
        };
        reader.onerror = () => reject(new Error('Ошибка чтения файла с диска'));
        reader.readAsDataURL(file);
      });

      const res = await apiRequest<{ url: string; mimeType: string; sizeBytes: number }>(
        '/api/admin/uploads',
        {
          method: 'POST',
          auth: true,
          body: JSON.stringify({ dataBase64 }),
        },
      );

      onChange(res.url);
      onUploaded?.(res.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить изображение');
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={inputId} className="block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
          {label}
        </label>
        <span className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
          PNG / JPG / WebP · до 3 МБ
        </span>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const dropped = e.dataTransfer.files?.[0];
          void processFile(dropped);
        }}
        className="flex flex-wrap items-center gap-3.5 rounded-xl p-3 transition-colors"
        style={{
          backgroundColor: dragOver ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
          border: dragOver ? '1px dashed var(--restavo-accent)' : '1px solid var(--restavo-border)',
        }}
      >
        <div
          className={`flex shrink-0 items-center justify-center overflow-hidden rounded-lg ${
            previewShape === 'square' ? 'h-16 w-16' : 'h-20 w-28'
          }`}
          style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)' }}
        >
          {safePreview ? (
            <img
              src={safePreview}
              alt={label}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          ) : (
            <AppIcon name="image" size={20} style={{ color: 'var(--restavo-muted)' }} />
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-2">
          {description && (
            <div className="text-xs leading-snug" style={{ color: 'var(--restavo-muted)' }}>
              {description}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              id={inputId}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={uploading}
              onChange={(e) => {
                void processFile(e.target.files?.[0]);
              }}
              className="sr-only"
            />

            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {uploading ? <AppIcon name="loader" size={13} className="animate-spin" /> : <AppIcon name="upload" size={13} />}
              <span>{uploading ? 'Загрузка…' : safePreview ? 'Заменить с диска' : 'Загрузить с диска'}</span>
            </button>

            <button
              type="button"
              disabled={uploading}
              onClick={() => void openLibraryPicker()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-85 disabled:opacity-50 whitespace-nowrap"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <AppIcon name="image" size={13} />
              <span>Из медиатеки</span>
            </button>

            {allowClear && safePreview && (
              <button
                type="button"
                disabled={uploading}
                onClick={() => {
                  setError(null);
                  onChange('');
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium transition-opacity hover:opacity-85 whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--restavo-surface)',
                  border: '1px solid var(--restavo-border)',
                  color: '#DC2626',
                }}
              >
                <AppIcon name="delete" size={13} />
                <span>Удалить</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg px-2.5 py-1.5 text-xs font-medium"
          style={{ backgroundColor: 'rgba(220, 38, 38, 0.1)', color: '#DC2626' }}
        >
          {error}
        </div>
      )}

      <Modal
        opened={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        title="Выбор изображения из Медиатеки"
        size="lg"
        centered
      >
        <div className="space-y-3">
          <input
            type="text"
            value={librarySearch}
            onChange={(e) => setLibrarySearch(e.target.value)}
            placeholder="Поиск по имени файла, папке или Alt-тексту…"
            className="h-9 w-full rounded-xl px-3 text-xs outline-none"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          />
          {libraryLoading ? (
            <div className="py-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Загрузка медиатеки…
            </div>
          ) : (
            <div className="grid max-h-[360px] grid-cols-2 gap-2.5 overflow-y-auto sm:grid-cols-3">
              {libraryAssets
                .filter((a) => {
                  const q = librarySearch.trim().toLowerCase();
                  if (!q) return true;
                  return `${a.filename} ${a.altText} ${a.folder}`.toLowerCase().includes(q);
                })
                .map((asset) => (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => {
                      onChange(asset.url);
                      onUploaded?.(asset.url);
                      setLibraryOpen(false);
                    }}
                    className="group overflow-hidden rounded-xl text-left transition-colors"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border:
                        asset.url === value
                          ? '2px solid var(--restavo-accent)'
                          : '1px solid var(--restavo-border)',
                    }}
                  >
                    <div className="aspect-video w-full overflow-hidden" style={{ backgroundColor: 'var(--restavo-surface)' }}>
                      <img
                        src={asset.url}
                        alt={asset.altText || asset.filename}
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="p-2">
                      <div className="truncate text-[11px] font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {asset.altText || asset.filename}
                      </div>
                      <div className="text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                        {asset.folder} · исп.: {asset.usageCount}
                      </div>
                    </div>
                  </button>
                ))}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
