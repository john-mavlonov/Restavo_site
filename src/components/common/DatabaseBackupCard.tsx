import React, { useState } from 'react';
import { AppIcon } from '../icons/AppIcon';
import { getAuthToken } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';

export function DatabaseBackupCard() {
  const { notifySuccess, notifyInfo } = usePlatform();
  const [downloading, setDownloading] = useState(false);
  const [lastBackupInfo, setLastBackupInfo] = useState<string | null>(null);

  const downloadPostgresBackup = async () => {
    setDownloading(true);
    try {
      const token = getAuthToken();
      const res = await fetch('/api/admin/backup/postgresql', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errPayload.error || `Ошибка сервера (${res.status})`);
      }
      const sha256Header = res.headers.get('X-Backup-SHA256') ?? '';
      const blob = await res.blob();
      const stamp = new Date().toISOString().slice(0, 10);
      const filename = `restavo-pg-backup-${stamp}.json`;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);

      const kb = Math.max(1, Math.round(blob.size / 1024));
      const timeLabel = new Date().toTimeString().slice(0, 5);
      const shaShort = sha256Header ? ` · sha256:${sha256Header.slice(0, 10)}` : '';
      setLastBackupInfo(`${filename} · ${kb} КБ${shaShort} · ${timeLabel}`);
      notifySuccess(
        'Резервная копия PostgreSQL скачана',
        `${filename} (${kb} КБ) · запись добавлена в журнал аудита`,
      );
    } catch (err) {
      notifyInfo(
        'Не удалось скачать бэкап',
        err instanceof Error ? err.message : 'Проверьте права доступа администратора',
      );
    } finally {
      setDownloading(false);
    }
  };

  return (
    <section className="restavo-surface p-5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <AppIcon name="database" size={16} style={{ color: 'var(--restavo-accent)' }} />
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Резервное копирование PostgreSQL
            </h3>
          </div>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
            Формирует консистентный логический снимок всех 22 таблиц PostgreSQL в транзакции SERIALIZABLE с контрольной суммой SHA-256 без остановки приёма заказов.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <button
          type="button"
          disabled={downloading}
          onClick={() => void downloadPostgresBackup()}
          className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-semibold whitespace-nowrap transition-opacity hover:opacity-90 disabled:opacity-50"
          style={{
            backgroundColor: 'var(--restavo-accent)',
            color: 'var(--restavo-accent-contrast)',
          }}
        >
          <AppIcon name="download" size={15} />
          <span>{downloading ? 'Формируем снимок PostgreSQL…' : 'Скачать снимок PostgreSQL (.json)'}</span>
        </button>

        {lastBackupInfo && (
          <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
            Последний: {lastBackupInfo}
          </span>
        )}
      </div>
    </section>
  );
}
