import React, { useCallback, useEffect, useState } from 'react';
import { AppIcon } from '../icons/AppIcon';
import { apiV1 } from '../../api/client';
import type { StorefrontConfig } from '../../types/domain';

interface DesignStudioBarProps {
  currentConfig: StorefrontConfig;
  hasLocalChanges?: boolean;
  onLoadedStudio?: (draft: StorefrontConfig | null, live: StorefrontConfig | null) => void;
  onDraftSaved?: (saved: StorefrontConfig) => void;
  onRestoreDraft: (draft: StorefrontConfig) => void;
  onPublished?: (published: StorefrontConfig) => void;
  notifySuccess: (title: string, message?: string) => void;
  notifyInfo: (title: string, message?: string) => void;
}

export function DesignStudioBar({
  currentConfig,
  hasLocalChanges = false,
  onLoadedStudio,
  onDraftSaved,
  onRestoreDraft,
  onPublished,
  notifySuccess,
  notifyInfo,
}: DesignStudioBarProps) {
  const [draftRev, setDraftRev] = useState(1);
  const [liveRev, setLiveRev] = useState(1);
  const [undoDepth, setUndoDepth] = useState(0);
  const [hasUnpublished, setHasUnpublished] = useState(false);
  const [publishedAt, setPublishedAt] = useState<string | null>(null);
  const [busy, setBusy] = useState<'draft' | 'undo' | 'discard' | 'publish' | null>(null);

  // Expanded Studio panel tabs: WOFF2 typography, Geometry tokens
  const [studioPanel, setStudioPanel] = useState<'none' | 'typography' | 'geometry'>('none');
  const [customWoff2Url, setCustomWoff2Url] = useState('');
  const [customFontFamily, setCustomFontFamily] = useState('Onest');
  const [containerMaxWidth, setContainerMaxWidth] = useState(1280);
  const [cardGapPx, setCardGapPx] = useState(16);

  const loadState = useCallback(async () => {
    try {
      const res = await apiV1.getDesignStudio();
      setDraftRev(res.draftRevision);
      setLiveRev(res.liveRevision);
      setUndoDepth(res.undoDepth);
      setHasUnpublished(res.hasUnpublishedChanges);
      setPublishedAt(res.publishedAt);
      if (onLoadedStudio) {
        const draftObj = res.draft && Object.keys(res.draft).length > 0 ? (res.draft as unknown as StorefrontConfig) : null;
        const liveObj = res.live && Object.keys(res.live).length > 0 ? (res.live as unknown as StorefrontConfig) : null;
        onLoadedStudio(draftObj, liveObj);
      }
    } catch {
      // Keep defaults on transient load error
    }
  }, [onLoadedStudio]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const handleSaveDraft = async () => {
    setBusy('draft');
    try {
      const enrichedDraft: Record<string, unknown> = {
        ...(currentConfig as unknown as Record<string, unknown>),
        studioTokens: {
          typography: { fontFamily: customFontFamily, customWoff2Url: customWoff2Url.trim() || null },
          geometry: { radiusPx: currentConfig.radiusPx, containerMaxWidth, cardGapPx },
        },
      };
      const res = await apiV1.saveDesignStudioDraft(enrichedDraft);
      setDraftRev(res.draftRevision);
      setUndoDepth(res.undoDepth);
      setHasUnpublished(true);
      onDraftSaved?.(currentConfig);
      notifySuccess('Черновик дизайна сохранён', `Ревизия draft v${res.draftRevision} · Live не затронут`);
    } catch (err) {
      notifyInfo('Ошибка сохранения черновика', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(null);
    }
  };

  const handleUndo = async () => {
    setBusy('undo');
    try {
      const res = await apiV1.undoDesignStudioDraft();
      setDraftRev(res.draftRevision);
      setUndoDepth(res.undoDepth);
      onRestoreDraft(res.draft as unknown as StorefrontConfig);
      notifySuccess('Черновик откачен (Undo)', `Восстановлена предыдущая версия draft v${res.draftRevision}`);
    } catch (err) {
      notifyInfo('Не удалось выполнить Undo', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(null);
    }
  };

  const handleDiscard = async () => {
    setBusy('discard');
    try {
      const res = await apiV1.discardDesignStudioDraft();
      setDraftRev(res.draftRevision);
      setUndoDepth(0);
      setHasUnpublished(false);
      onRestoreDraft(res.draft as unknown as StorefrontConfig);
      notifySuccess('Черновик сброшен', 'Восстановлена текущая опубликованная версия Live');
    } catch (err) {
      notifyInfo('Не удалось сбросить черновик', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(null);
    }
  };

  const handlePublish = async () => {
    setBusy('publish');
    try {
      await apiV1.saveDesignStudioDraft(currentConfig as unknown as Record<string, unknown>);
      const res = await apiV1.publishDesignStudio();
      setLiveRev(res.liveRevision);
      setPublishedAt(res.publishedAt);
      setHasUnpublished(false);
      onPublished?.(currentConfig);
      notifySuccess('Витрина атомарно опубликована', `Активная версия Live v${res.liveRevision}`);
    } catch (err) {
      notifyInfo('Ошибка публикации витрины', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(null);
    }
  };

  const effectiveDirty = hasUnpublished || hasLocalChanges;

  return (
    <div className="restavo-surface p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: effectiveDirty ? '#D97706' : '#16A34A' }}
          />
          <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            {effectiveDirty ? 'Есть неопубликованные правки в черновике' : 'Черновик синхронизирован с Live'}
          </span>
          <span className="font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
            · Draft v{draftRev} · Live v{liveRev}
            {publishedAt ? ` · опубл. ${new Date(publishedAt).toLocaleString('ru-RU')}` : ''}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {effectiveDirty && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleDiscard()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-muted)',
              }}
            >
              {busy === 'discard' ? 'Сброс…' : 'Сбросить черновик'}
            </button>
          )}

          <button
            type="button"
            disabled={busy !== null || undoDepth === 0}
            onClick={() => void handleUndo()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <AppIcon name="arrowLeft" size={13} />
            Undo ({undoDepth})
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleSaveDraft()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <AppIcon name="save" size={13} />
            {busy === 'draft' ? 'Сохранение…' : 'Сохранить черновик'}
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handlePublish()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
            style={{
              backgroundColor: 'var(--restavo-accent)',
              color: 'var(--restavo-accent-contrast)',
            }}
          >
            {busy === 'publish' ? 'Публикация…' : 'Опубликовать в Live'}
          </button>
        </div>
      </div>

      {/* Extended Design Studio Token Toolbars (Chapters 27-28) */}
      <div className="flex flex-wrap items-center gap-2 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
        {(
          [
            { id: 'typography', label: 'Типографика и WOFF2' },
            { id: 'geometry', label: 'Токены геометрии' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStudioPanel((cur) => (cur === tab.id ? 'none' : tab.id))}
            className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
            style={{
              backgroundColor: studioPanel === tab.id ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
              color: studioPanel === tab.id ? 'var(--restavo-accent)' : 'var(--restavo-heading)',
              border: '1px solid var(--restavo-border)',
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {studioPanel === 'typography' && (
        <div
          className="grid grid-cols-1 gap-3 rounded-xl p-3.5 md:grid-cols-2"
          style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
        >
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Семейство шрифта витрины (ARC-050)
            </label>
            <input
              type="text"
              value={customFontFamily}
              onChange={(e) => setCustomFontFamily(e.target.value)}
              placeholder="Onest, Inter, Manrope"
              className="h-9 w-full rounded-lg px-3 text-xs outline-none"
              style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              URL собственного шрифта (.woff2)
            </label>
            <input
              type="url"
              value={customWoff2Url}
              onChange={(e) => setCustomWoff2Url(e.target.value)}
              placeholder="https://cdn.example.com/fonts/brand.woff2"
              className="h-9 w-full rounded-lg px-3 text-xs font-mono-tabular outline-none"
              style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-text)' }}
            />
          </div>
        </div>
      )}

      {studioPanel === 'geometry' && (
        <div
          className="grid grid-cols-1 gap-3 rounded-xl p-3.5 sm:grid-cols-3"
          style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
        >
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Скругление карточек (px)
            </label>
            <input
              type="number"
              min={8}
              max={22}
              value={currentConfig.radiusPx}
              onChange={(e) => {
                const v = Number(e.target.value) || 14;
                const snapped: 8 | 14 | 22 = v >= 18 ? 22 : v >= 11 ? 14 : 8;
                onRestoreDraft({ ...currentConfig, radiusPx: snapped });
              }}
              className="font-mono-tabular h-9 w-full rounded-lg px-3 text-xs outline-none"
              style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Макс. ширина контейнера (px)
            </label>
            <input
              type="number"
              min={960}
              max={1600}
              step={40}
              value={containerMaxWidth}
              onChange={(e) => setContainerMaxWidth(Number(e.target.value) || 1280)}
              className="font-mono-tabular h-9 w-full rounded-lg px-3 text-xs outline-none"
              style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Отступ сетки товаров (px)
            </label>
            <input
              type="number"
              min={8}
              max={32}
              step={2}
              value={cardGapPx}
              onChange={(e) => setCardGapPx(Number(e.target.value) || 16)}
              className="font-mono-tabular h-9 w-full rounded-lg px-3 text-xs outline-none"
              style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
