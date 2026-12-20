import React, { useCallback, useEffect, useState } from 'react';
import { apiV1 } from '../../api/client';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';
import { AppIcon } from '../icons/AppIcon';

interface ApiKeyItem {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  enabled: boolean;
  lastUsedAt: string | null;
  createdBy: string;
  createdAt: string;
}

export function ExternalApiAndTmaPanel() {
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [scopeCatalog, setScopeCatalog] = useState(true);
  const [scopeOrders, setScopeOrders] = useState(true);
  const [scopeBranches, setScopeBranches] = useState(false);
  const [createdRawKey, setCreatedRawKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadKeys = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiV1.listExternalApiKeys();
      setKeys(res.keys);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить API-ключи');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const scopes: string[] = [];
    if (scopeCatalog) scopes.push('catalog:read');
    if (scopeOrders) scopes.push('orders:read');
    if (scopeBranches) scopes.push('branches:read');
    if (scopes.length === 0) {
      setError('Выберите хотя бы один scope.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await apiV1.createExternalApiKey({ name: name.trim(), scopes });
      setCreatedRawKey(res.rawKey);
      setName('');
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать API-ключ');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusy(true);
    try {
      await apiV1.deleteExternalApiKey(id);
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось удалить API-ключ');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Chapter 30: Scoped External Pull API Keys */}
      <section className="restavo-surface p-5 space-y-4">
        <div>
          <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Внешний Pull API и скоупированные API-ключи (ARC-154)
          </h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--restavo-muted)' }}>
            Эндпоинты <code className="font-mono-tabular">GET /api/external/v1/catalog</code> и{' '}
            <code className="font-mono-tabular">GET /api/external/v1/orders</code> с аутентификацией по заголовку{' '}
            <code className="font-mono-tabular">X-Api-Key</code>. В БД хранится только SHA-256 хэш ключа.
          </p>
        </div>

        {error && (
          <div
            className="rounded-xl px-3.5 py-2.5 text-xs font-medium"
            style={{ backgroundColor: 'rgba(220,38,38,0.08)', color: '#DC2626', border: '1px solid rgba(220,38,38,0.25)' }}
          >
            {error}
          </div>
        )}

        {createdRawKey && (
          <div
            className="rounded-xl p-3.5 space-y-1.5 text-xs"
            style={{ backgroundColor: 'rgba(22,163,74,0.08)', border: '1px solid rgba(22,163,74,0.3)', color: 'var(--restavo-heading)' }}
          >
            <div className="font-semibold" style={{ color: '#16A34A' }}>
              Новый API-ключ создан (показывается только один раз — сохраните сейчас):
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <code className="font-mono-tabular break-all rounded-lg px-2.5 py-1.5" style={{ backgroundColor: 'var(--restavo-surface)' }}>
                {createdRawKey}
              </code>
              <button
                type="button"
                onClick={() => void navigator.clipboard?.writeText(createdRawKey)}
                className="rounded-lg px-3 py-1.5 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                Скопировать
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleCreate} className="space-y-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Название интеграции (напр. 1С / BI / Агрегатор)"
              className="h-10 flex-1 min-w-[220px] rounded-xl px-3 text-sm outline-none"
              style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
            />
            <button
              type="submit"
              disabled={busy || !name.trim()}
              className="h-10 rounded-xl px-4 text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
              style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
            >
              Выпустить API-ключ
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <ThemedCheckbox checked={scopeCatalog} onChange={setScopeCatalog} label="catalog:read" />
            <ThemedCheckbox checked={scopeOrders} onChange={setScopeOrders} label="orders:read" />
            <ThemedCheckbox checked={scopeBranches} onChange={setScopeBranches} label="branches:read" />
          </div>
        </form>

        <div className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
          {loading ? (
            <div className="py-4 text-xs" style={{ color: 'var(--restavo-muted)' }}>Загрузка ключей…</div>
          ) : keys.length === 0 ? (
            <div className="py-4 text-xs" style={{ color: 'var(--restavo-muted)' }}>Активных внешних API-ключей пока нет.</div>
          ) : (
            keys.map((k) => (
              <div key={k.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>{k.name}</span>
                    <code className="font-mono-tabular" style={{ color: 'var(--restavo-accent)' }}>{k.keyPrefix}…</code>
                    <span style={{ color: 'var(--restavo-muted)' }}>· {k.scopes.join(', ')}</span>
                  </div>
                  <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Создал: {k.createdBy} · Последнее использование: {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString('ru-RU') : 'ещё не использовался'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDelete(k.id)}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium"
                  style={{ color: '#DC2626', border: '1px solid var(--restavo-border)' }}
                >
                  <AppIcon name="delete" size={13} />
                  Отозвать
                </button>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Chapter 31: Telegram Mini App (TMA) */}
      <section className="restavo-surface p-5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Telegram Mini App (TMA) на единой витрине (ARC-151)
          </h3>
          <span className="font-mono-tabular text-xs font-semibold" style={{ color: '#16A34A' }}>
            HMAC-SHA256 initData активен
          </span>
        </div>
        <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
          Витрина RESTAVO запускается внутри Telegram WebApp по вашему HTTPS-домену. Серверная верификация{' '}
          <code className="font-mono-tabular">POST /api/v1/public/tma/auth</code> проверяет криптографическую подпись{' '}
          <code className="font-mono-tabular">initData</code> по <code className="font-mono-tabular">TELEGRAM_BOT_TOKEN</code> и сроку давности (24 ч).
        </p>
      </section>
    </div>
  );
}
