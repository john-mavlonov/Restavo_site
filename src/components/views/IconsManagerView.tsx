import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NumericInput } from '../ui/NumericInput';
import { Modal, Switch } from '@mantine/core';
import { apiRequest } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import { IconProvider, IconScope, useIconSystem } from '../../context/IconContext';
import { AppIcon } from '../icons/AppIcon';
import { SvgAstRenderer } from '../icons/SvgAstRenderer';
import { IconPickerModal, type IconPickerSelection } from '../icons/IconPickerModal';
import { ThemedSelect } from '../ui/ThemedSelect';
import {
  DEFAULT_ICON_SYSTEM_CONFIG,
  ICON_AREAS_META,
  ICON_LIBRARIES,
  ICON_LIBRARY_IDS,
  ICON_SECTIONS_META,
  isStrokeWidthSupported,
} from '../../icons/libraryRegistry';
import {
  LIBRARY_PREVIEW_SAMPLE_IDS,
  SEMANTIC_ICON_REGISTRY,
} from '../../icons/semanticRegistry';
import type {
  CustomSvgIconRecord,
  IconAreaId,
  IconBundleResponse,
  IconColorMode,
  IconColorToken,
  IconDiagnosticsReport,
  IconExportPayload,
  IconItemOverride,
  IconLibraryId,
  IconRevisionRecord,
  IconScopeOverride,
  IconSectionId,
  IconSemanticId,
  IconSizeToken,
  IconStyleId,
  IconSystemConfig,
} from '../../types/icons';

type StudioTab = 'general' | 'scopes' | 'overrides' | 'custom' | 'diagnostics';

const SEMANTIC_CATEGORIES = [
  { id: 'all', label: 'Все категории' },
  { id: 'navigation', label: 'Навигация' },
  { id: 'commerce', label: 'Корзина и каталог' },
  { id: 'delivery', label: 'Доставка и карта' },
  { id: 'actions', label: 'Действия' },
  { id: 'status', label: 'Статусы и алерты' },
  { id: 'user', label: 'Гость и профиль' },
  { id: 'food', label: 'Кухня и блюда' },
  { id: 'admin', label: 'Админка' },
  { id: 'media', label: 'Медиа и система' },
] as const;

const COLOR_TOKEN_OPTIONS: { value: IconColorToken; label: string }[] = [
  { value: 'currentColor', label: 'Наследовать текст (currentColor)' },
  { value: 'heading', label: 'Заголовки (heading)' },
  { value: 'text', label: 'Основной текст (text)' },
  { value: 'muted', label: 'Вторичный (muted)' },
  { value: 'accent', label: 'Бренд-акцент (accent)' },
  { value: 'success', label: 'Успех (зелёный)' },
  { value: 'warning', label: 'Предупреждение (янтарный)' },
  { value: 'error', label: 'Ошибка (красный)' },
];

const APPLIED_LEVEL_LABELS: Record<string, string> = {
  override: 'Индивидуальная',
  section: 'Раздел',
  area: 'Область',
  global: 'Глобальная',
  altStyle: 'Альт. стиль',
  fallbackLibrary: 'Резервная библ.',
  builtinFallback: 'Встроенный резерв',
};

const ALL_SEMANTIC_LIST = Object.values(SEMANTIC_ICON_REGISTRY);

function stripMetaForCompare(cfg: IconSystemConfig): string {
  return JSON.stringify({
    global: cfg.global,
    areas: cfg.areas,
    sections: cfg.sections,
    overrides: cfg.overrides,
  });
}

export function IconsManagerView() {
  const { notifySuccess, notifyInfo } = usePlatform();
  const { applyBundle } = useIconSystem();

  const [activeTab, setActiveTab] = usePersistedTab<StudioTab>({
    storageKey: 'icons_studio_tab',
    queryParam: 'tab',
    defaultValue: 'general',
  });
  const [loading, setLoading] = useState(true);
  const [publishedConfig, setPublishedConfig] = useState<IconSystemConfig>(DEFAULT_ICON_SYSTEM_CONFIG);
  const [workingConfig, setWorkingConfig] = useState<IconSystemConfig>(DEFAULT_ICON_SYSTEM_CONFIG);
  const [savedWorkingSnapshot, setSavedWorkingSnapshot] = useState<string>('');
  const isIconsDirty = useMemo(
    () => !loading && Boolean(savedWorkingSnapshot) && JSON.stringify(workingConfig) !== savedWorkingSnapshot,
    [loading, workingConfig, savedWorkingSnapshot],
  );
  useUnsavedChanges('icons_studio_draft', isIconsDirty, 'Несохранённые правки иконок');
  const [hasServerDraft, setHasServerDraft] = useState(false);

  const [stateBundle, setStateBundle] = useState<IconBundleResponse | null>(null);
  const [previewBundle, setPreviewBundle] = useState<IconBundleResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [revisions, setRevisions] = useState<IconRevisionRecord[]>([]);
  const [customIcons, setCustomIcons] = useState<CustomSvgIconRecord[]>([]);

  const [savingDraft, setSavingDraft] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  // Live Preview controls
  const [previewTheme, setPreviewTheme] = useState<'light' | 'dark'>('light');
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'phone'>('desktop');

  // Individual icons tab state
  const [overrideSearch, setOverrideSearch] = useState('');
  const [overrideCategory, setOverrideCategory] = useState<string>('all');
  const [onlyOverridden, setOnlyOverridden] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<IconSemanticId | null>(null);
  const [editingStyleTarget, setEditingStyleTarget] = useState<IconSemanticId | null>(null);

  // Custom SVG form state
  const [customSearch, setCustomSearch] = useState('');
  const [customName, setCustomName] = useState('');
  const [customSlug, setCustomSlug] = useState('');
  const [customDesc, setCustomDesc] = useState('');
  const [customSvgCode, setCustomSvgCode] = useState('');
  const [customAdaptColor, setCustomAdaptColor] = useState(true);
  const [customSubmitting, setCustomSubmitting] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);
  const [editingCustomId, setEditingCustomId] = useState<string | null>(null);
  const svgFileInputRef = useRef<HTMLInputElement | null>(null);

  // Diagnostics & Import/Export state
  const [diagnostics, setDiagnostics] = useState<IconDiagnosticsReport | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [exportIncludeCustom, setExportIncludeCustom] = useState(true);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importMode, setImportMode] = useState<'replace' | 'merge'>('replace');
  const [importRawJson, setImportRawJson] = useState('');
  const [importPreview, setImportPreview] = useState<{
    summary: string[];
    customIconsToImportCount: number;
  } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const importFileRef = useRef<HTMLInputElement | null>(null);

  const isDirty = useMemo(
    () => stripMetaForCompare(workingConfig) !== stripMetaForCompare(publishedConfig),
    [workingConfig, publishedConfig],
  );

  // Warn before browser refresh/close if unsaved changes exist
  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        published: IconSystemConfig;
        draft: IconSystemConfig | null;
        bundle: IconBundleResponse;
        revisions: IconRevisionRecord[];
        customIcons: CustomSvgIconRecord[];
      }>('/api/admin/icons/state', { auth: true });

      setPublishedConfig(res.published);
      const loadedWorking = res.draft ?? res.published;
      setWorkingConfig(loadedWorking);
      setSavedWorkingSnapshot(JSON.stringify(loadedWorking));
      setHasServerDraft(Boolean(res.draft));
      setStateBundle(res.bundle);
      setPreviewBundle(res.bundle);
      setRevisions(res.revisions);
      setCustomIcons(res.customIcons);
    } catch (err) {
      notifyInfo(
        'Ошибка загрузки иконок',
        err instanceof Error ? err.message : 'Не удалось загрузить настройки иконок',
      );
    } finally {
      setLoading(false);
    }
  }, [notifyInfo]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  // Debounced live preview bundle update (isolated — never mutates live site!)
  useEffect(() => {
    if (loading) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setPreviewLoading(true);
      try {
        const nextPreview = await apiRequest<IconBundleResponse>('/api/admin/icons/preview-bundle', {
          method: 'POST',
          auth: true,
          body: JSON.stringify({ config: workingConfig }),
        });
        if (!cancelled) {
          setPreviewBundle(nextPreview);
        }
      } catch {
        // Keep last valid preview
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    }, 160);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [workingConfig, loading]);

  const runDiagnosticsCheck = useCallback(async () => {
    setDiagLoading(true);
    try {
      const res = await apiRequest<{ report: IconDiagnosticsReport }>('/api/admin/icons/diagnostics', {
        method: 'POST',
        auth: true,
        body: JSON.stringify({ config: workingConfig }),
      });
      setDiagnostics(res.report);
    } catch (err) {
      notifyInfo(
        'Диагностика не выполнена',
        err instanceof Error ? err.message : 'Проверьте соединение с сервером',
      );
    } finally {
      setDiagLoading(false);
    }
  }, [workingConfig, notifyInfo]);

  useEffect(() => {
    if (activeTab === 'diagnostics' && !diagnostics && !loading) {
      void runDiagnosticsCheck();
    }
  }, [activeTab, diagnostics, loading, runDiagnosticsCheck]);

  // Global config helpers
  const activeLibDef = ICON_LIBRARIES[workingConfig.global.library];
  const strokeSupported = isStrokeWidthSupported(
    workingConfig.global.library,
    workingConfig.global.style,
  );

  const updateGlobal = (patch: Partial<IconSystemConfig['global']>) => {
    setWorkingConfig((prev) => ({
      ...prev,
      global: { ...prev.global, ...patch },
    }));
  };

  const handleSelectGlobalLibrary = (libId: IconLibraryId) => {
    const def = ICON_LIBRARIES[libId];
    const keepStyle = def.styles.some((s) => s.id === workingConfig.global.style)
      ? workingConfig.global.style
      : def.defaultStyle;
    updateGlobal({ library: libId, style: keepStyle });
  };

  const updateAreaScope = (areaId: IconAreaId, patch: Partial<IconScopeOverride>) => {
    setWorkingConfig((prev) => {
      const current = prev.areas[areaId] ?? { inherit: true };
      const next: IconScopeOverride = { ...current, ...patch };
      if (!next.inherit && !next.library) {
        next.library = prev.global.library;
        next.style = prev.global.style;
      }
      if (patch.library) {
        const libDef = ICON_LIBRARIES[patch.library];
        if (!next.style || !libDef.styles.some((s) => s.id === next.style)) {
          next.style = libDef.defaultStyle;
        }
      }
      return {
        ...prev,
        areas: { ...prev.areas, [areaId]: next },
      };
    });
  };

  const updateSectionScope = (sectionId: IconSectionId, patch: Partial<IconScopeOverride>) => {
    setWorkingConfig((prev) => {
      const current = prev.sections[sectionId] ?? { inherit: true };
      const next: IconScopeOverride = { ...current, ...patch };
      if (!next.inherit && !next.library) {
        next.library = prev.global.library;
        next.style = prev.global.style;
      }
      if (patch.library) {
        const libDef = ICON_LIBRARIES[patch.library];
        if (!next.style || !libDef.styles.some((s) => s.id === next.style)) {
          next.style = libDef.defaultStyle;
        }
      }
      return {
        ...prev,
        sections: { ...prev.sections, [sectionId]: next },
      };
    });
  };

  const setItemOverride = (semanticId: IconSemanticId, override: IconItemOverride | null) => {
    setWorkingConfig((prev) => {
      const nextOverrides = { ...prev.overrides };
      if (!override) {
        delete nextOverrides[semanticId];
      } else {
        nextOverrides[semanticId] = override;
      }
      return { ...prev, overrides: nextOverrides };
    });
  };

  const handlePickerSelect = (selection: IconPickerSelection) => {
    if (!pickerTarget) return;
    if (!selection) {
      setItemOverride(pickerTarget, null);
      return;
    }
    const existing = workingConfig.overrides[pickerTarget];
    if (selection.source === 'custom') {
      setItemOverride(pickerTarget, {
        ...existing,
        source: 'custom',
        customSvgId: selection.customSvgId,
        library: undefined,
        style: undefined,
        iconName: undefined,
      });
    } else {
      setItemOverride(pickerTarget, {
        ...existing,
        source: 'library',
        library: selection.library,
        style: selection.style,
        iconName: selection.iconName,
        customSvgId: undefined,
      });
    }
  };

  // Draft / Publish / Discard / Reset / Revert
  const handleSaveDraft = async () => {
    setSavingDraft(true);
    try {
      await apiRequest('/api/admin/icons/draft', {
        method: 'PUT',
        auth: true,
        body: JSON.stringify({ config: workingConfig }),
      });
      setHasServerDraft(true);
      setSavedWorkingSnapshot(JSON.stringify(workingConfig));
      notifySuccess('Черновик сохранён', 'Изменения сохранены без публикации на витрину');
    } catch (err) {
      notifyInfo('Ошибка черновика', err instanceof Error ? err.message : 'Не удалось сохранить черновик');
    } finally {
      setSavingDraft(false);
    }
  };

  const handlePublish = async () => {
    setPublishing(true);
    try {
      const libName = ICON_LIBRARIES[workingConfig.global.library].shortName;
      const res = await apiRequest<{
        ok: boolean;
        published: IconSystemConfig;
        bundle: IconBundleResponse;
        revisions: IconRevisionRecord[];
      }>('/api/admin/icons/publish', {
        method: 'POST',
        auth: true,
        body: JSON.stringify({
          config: workingConfig,
          note: `${libName} · ${workingConfig.global.style} (${Object.keys(workingConfig.overrides).length} переоп.)`,
        }),
      });
      setPublishedConfig(res.published);
      setWorkingConfig(res.published);
      setSavedWorkingSnapshot(JSON.stringify(res.published));
      setHasServerDraft(false);
      setStateBundle(res.bundle);
      setPreviewBundle(res.bundle);
      setRevisions(res.revisions);
      applyBundle(res.bundle);
      notifySuccess(
        `Опубликовано (v${res.published.configVersion})`,
        'Витрина и админка обновились без перезагрузки',
      );
    } catch (err) {
      notifyInfo('Ошибка публикации', err instanceof Error ? err.message : 'Не удалось опубликовать');
    } finally {
      setPublishing(false);
    }
  };

  const handleDiscard = async () => {
    if (hasServerDraft) {
      try {
        await apiRequest('/api/admin/icons/draft', { method: 'DELETE', auth: true });
        setHasServerDraft(false);
      } catch {
        // ignore
      }
    }
    setWorkingConfig(publishedConfig);
    notifyInfo('Изменения отменены', 'Возвращена текущая опубликованная конфигурация');
  };

  const handleResetFactory = async () => {
    setResetting(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        published: IconSystemConfig;
        bundle: IconBundleResponse;
        revisions: IconRevisionRecord[];
      }>('/api/admin/icons/reset', { method: 'POST', auth: true });
      setPublishedConfig(res.published);
      setWorkingConfig(res.published);
      setSavedWorkingSnapshot(JSON.stringify(res.published));
      setHasServerDraft(false);
      setStateBundle(res.bundle);
      setPreviewBundle(res.bundle);
      setRevisions(res.revisions);
      applyBundle(res.bundle);
      setConfirmResetOpen(false);
      notifySuccess('Сброшено к Solar Linear', 'Восстановлена заводская конфигурация иконок');
    } catch (err) {
      notifyInfo('Ошибка сброса', err instanceof Error ? err.message : 'Не удалось сбросить');
    } finally {
      setResetting(false);
    }
  };

  const handleRevertRevision = async (revId: string) => {
    setPublishing(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        published: IconSystemConfig;
        bundle: IconBundleResponse;
        revisions: IconRevisionRecord[];
      }>(`/api/admin/icons/revert/${encodeURIComponent(revId)}`, {
        method: 'POST',
        auth: true,
      });
      setPublishedConfig(res.published);
      setWorkingConfig(res.published);
      setSavedWorkingSnapshot(JSON.stringify(res.published));
      setHasServerDraft(false);
      setStateBundle(res.bundle);
      setPreviewBundle(res.bundle);
      setRevisions(res.revisions);
      applyBundle(res.bundle);
      notifySuccess(`Откат выполнен (v${res.published.configVersion})`, 'Конфигурация восстановлена из истории');
    } catch (err) {
      notifyInfo('Ошибка отката', err instanceof Error ? err.message : 'Не удалось откатить версию');
    } finally {
      setPublishing(false);
    }
  };

  // Custom SVG upload / save / delete
  const handleSvgFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setCustomError(null);
    if (!file.name.toLowerCase().endsWith('.svg') && file.type !== 'image/svg+xml') {
      setCustomError('Пожалуйста, выберите файл в формате .svg');
      return;
    }
    if (file.size > 32 * 1024) {
      setCustomError('Размер SVG превышает 32 КБ.');
      return;
    }
    const text = await file.text();
    setCustomSvgCode(text);
    if (!customName.trim()) {
      setCustomName(file.name.replace(/\.svg$/i, '').replace(/[-_]+/g, ' '));
    }
  };

  const handleSubmitCustomSvg = async (e: React.FormEvent) => {
    e.preventDefault();
    setCustomError(null);
    setCustomSubmitting(true);
    try {
      if (editingCustomId) {
        const res = await apiRequest<{ ok: boolean; customIcons: CustomSvgIconRecord[] }>(
          `/api/admin/icons/custom/${encodeURIComponent(editingCustomId)}`,
          {
            method: 'PUT',
            auth: true,
            body: JSON.stringify({
              name: customName.trim(),
              description: customDesc.trim(),
              rawSvg: customSvgCode.trim() || undefined,
              adaptColor: customAdaptColor,
            }),
          },
        );
        setCustomIcons(res.customIcons);
        setEditingCustomId(null);
        setCustomName('');
        setCustomSlug('');
        setCustomDesc('');
        setCustomSvgCode('');
        notifySuccess('SVG-иконка обновлена', 'Изменения прошли санитизацию и сохранены');
      } else {
        const res = await apiRequest<{ ok: boolean; customIcons: CustomSvgIconRecord[] }>(
          '/api/admin/icons/custom',
          {
            method: 'POST',
            auth: true,
            body: JSON.stringify({
              name: customName.trim(),
              slug: customSlug.trim() || undefined,
              description: customDesc.trim(),
              rawSvg: customSvgCode.trim(),
              adaptColor: customAdaptColor,
            }),
          },
        );
        setCustomIcons(res.customIcons);
        setCustomName('');
        setCustomSlug('');
        setCustomDesc('');
        setCustomSvgCode('');
        notifySuccess('SVG-иконка загружена', 'Теперь её можно назначить любой иконке интерфейса');
      }
    } catch (err) {
      setCustomError(err instanceof Error ? err.message : 'SVG не прошёл проверку безопасности');
    } finally {
      setCustomSubmitting(false);
    }
  };

  const handleDeleteCustomSvg = async (ci: CustomSvgIconRecord) => {
    try {
      const res = await apiRequest<{
        ok: boolean;
        clearedSemanticIds: IconSemanticId[];
        customIcons: CustomSvgIconRecord[];
        published: IconSystemConfig;
      }>(`/api/admin/icons/custom/${encodeURIComponent(ci.id)}`, {
        method: 'DELETE',
        auth: true,
      });
      setCustomIcons(res.customIcons);
      if (res.clearedSemanticIds.length > 0) {
        setPublishedConfig(res.published);
        setWorkingConfig((prev) => {
          const nextOv = { ...prev.overrides };
          for (const id of res.clearedSemanticIds) delete nextOv[id];
          return { ...prev, overrides: nextOv };
        });
      }
      notifyInfo(
        `Иконка «${ci.name}» удалена`,
        res.clearedSemanticIds.length > 0
          ? `Сброшено привязок: ${res.clearedSemanticIds.length}`
          : 'Привязок в интерфейсе не было',
      );
    } catch (err) {
      notifyInfo('Не удалось удалить SVG', err instanceof Error ? err.message : 'Ошибка сервера');
    }
  };

  // Export / Import JSON
  const handleExportJson = async () => {
    try {
      const payload = await apiRequest<IconExportPayload>(
        `/api/admin/icons/export?includeCustom=${exportIncludeCustom ? '1' : '0'}`,
        { auth: true },
      );
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `restavo-icons-v${payload.config.configVersion}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notifySuccess('Конфигурация экспортирована', `restavo-icons-v${payload.config.configVersion}.json`);
    } catch (err) {
      notifyInfo('Ошибка экспорта', err instanceof Error ? err.message : 'Не удалось выгрузить JSON');
    }
  };

  const handlePreviewImport = async (rawText: string, mode: 'replace' | 'merge') => {
    setImportError(null);
    setImportPreview(null);
    if (!rawText.trim()) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      setImportError('Некорректный синтаксис JSON-файла.');
      return;
    }
    setImportBusy(true);
    try {
      const res = await apiRequest<{
        ok: true;
        summary: string[];
        customIconsToImport: unknown[];
      }>('/api/admin/icons/import/preview', {
        method: 'POST',
        auth: true,
        body: JSON.stringify({ payload: parsed, mode }),
      });
      setImportPreview({
        summary: res.summary,
        customIconsToImportCount: res.customIconsToImport.length,
      });
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Файл не прошёл валидацию');
    } finally {
      setImportBusy(false);
    }
  };

  const handleApplyImport = async () => {
    setImportError(null);
    setImportBusy(true);
    try {
      const parsed = JSON.parse(importRawJson);
      await apiRequest('/api/admin/icons/import/apply', {
        method: 'POST',
        auth: true,
        body: JSON.stringify({ payload: parsed, mode: importMode }),
      });
      setImportModalOpen(false);
      setImportRawJson('');
      setImportPreview(null);
      await loadState();
      notifySuccess('Конфигурация импортирована и опубликована', 'Новые настройки иконок применены');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Не удалось применить импорт');
    } finally {
      setImportBusy(false);
    }
  };

  // Filtered lists
  const filteredSemanticIcons = useMemo(() => {
    const q = overrideSearch.trim().toLowerCase();
    return ALL_SEMANTIC_LIST.filter((item) => {
      if (overrideCategory !== 'all' && item.category !== overrideCategory) return false;
      if (onlyOverridden && !workingConfig.overrides[item.id]) return false;
      if (!q) return true;
      return (
        item.id.toLowerCase().includes(q) ||
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.keywords.some((kw) => kw.toLowerCase().includes(q))
      );
    });
  }, [overrideSearch, overrideCategory, onlyOverridden, workingConfig.overrides]);

  const customUsageMap = useMemo(() => {
    const map = new Map<string, IconSemanticId[]>();
    for (const [semId, ov] of Object.entries(workingConfig.overrides)) {
      if (ov?.source === 'custom' && ov.customSvgId) {
        const list = map.get(ov.customSvgId) ?? [];
        list.push(semId as IconSemanticId);
        map.set(ov.customSvgId, list);
      }
    }
    return map;
  }, [workingConfig.overrides]);

  const filteredCustomIcons = useMemo(() => {
    const q = customSearch.trim().toLowerCase();
    if (!q) return customIcons;
    return customIcons.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.slug.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q),
    );
  }, [customIcons, customSearch]);

  if (loading) {
    return (
      <div className="space-y-4 py-4">
        <div className="h-12 w-72 animate-pulse rounded-2xl" style={{ backgroundColor: 'var(--restavo-section)' }} />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-36 animate-pulse rounded-2xl" style={{ backgroundColor: 'var(--restavo-surface)' }} />
          ))}
        </div>
      </div>
    );
  }

  const previewBg = previewTheme === 'dark' ? '#121318' : '#FAF8F5';
  const previewSurface = previewTheme === 'dark' ? '#1C1E26' : '#FFFFFF';
  const previewMutedBg = previewTheme === 'dark' ? '#252834' : '#F3F1EC';
  const previewBorder = previewTheme === 'dark' ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.09)';
  const previewHeading = previewTheme === 'dark' ? '#F8FAFC' : '#18181B';
  const previewMuted = previewTheme === 'dark' ? '#9CA3AF' : '#71717A';

  return (
    <div className="space-y-5 pb-24">
      {/* Studio Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
              Центр управления иконками
            </h2>
            <span
              className="font-mono-tabular rounded-lg px-2 py-0.5 text-[11px] font-bold"
              style={{
                backgroundColor: 'var(--restavo-accent-soft)',
                color: 'var(--restavo-accent)',
              }}
            >
              v{publishedConfig.configVersion}
            </span>
            {isDirty && (
              <span
                className="rounded-lg px-2 py-0.5 text-[11px] font-semibold"
                style={{ backgroundColor: 'rgba(217, 119, 6, 0.14)', color: '#D97706' }}
              >
                Есть неопубликованные изменения
              </span>
            )}
          </div>
          <p className="mt-1 text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Динамическая смена библиотек (8 локальных коллекций Iconify), стилей, правил по разделам и пользовательских SVG без пересборки.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleExportJson()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
            style={{
              backgroundColor: 'var(--restavo-surface)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <AppIcon name="download" size={14} />
            <span>Экспорт JSON</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setImportError(null);
              setImportPreview(null);
              setImportModalOpen(true);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
            style={{
              backgroundColor: 'var(--restavo-surface)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <AppIcon name="upload" size={14} />
            <span>Импорт JSON</span>
          </button>
        </div>
      </div>

      {/* 5-Tab Bar */}
      <div
        className="flex gap-1 overflow-x-auto rounded-2xl p-1.5"
        style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
      >
        {(
          [
            { id: 'general', label: 'Основные настройки', icon: 'palette' as const },
            { id: 'scopes', label: 'По разделам', icon: 'layers' as const },
            {
              id: 'overrides',
              label: `Индивидуальные (${Object.keys(workingConfig.overrides).length})`,
              icon: 'edit' as const,
            },
            { id: 'custom', label: `Свои SVG (${customIcons.length})`, icon: 'upload' as const },
            { id: 'diagnostics', label: 'Диагностика и версии', icon: 'shield' as const },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className="inline-flex h-9 shrink-0 items-center gap-2 rounded-xl px-3.5 text-xs font-semibold transition-all whitespace-nowrap"
              style={{
                backgroundColor: active ? 'var(--restavo-surface)' : 'transparent',
                color: active ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                boxShadow: active ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
              }}
            >
              <AppIcon name={tab.icon} size={15} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Split Workspace: Controls (Left 8 cols) + Isolated Live Preview (Right 4 cols) */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-8">
          {/* ==================== TAB 1: GENERAL ==================== */}
          {activeTab === 'general' && (
            <>
              {/* 8 Libraries Grid */}
              <section className="restavo-surface p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                      Библиотека иконок по умолчанию
                    </h3>
                    <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      Все 8 библиотек установлены локально на сервере и отдаются единым бандлом без внешних запросов.
                    </p>
                  </div>
                  <span className="font-mono-tabular text-xs font-semibold" style={{ color: 'var(--restavo-accent)' }}>
                    Активна: {activeLibDef.name}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {ICON_LIBRARY_IDS.map((libId) => {
                    const lib = ICON_LIBRARIES[libId];
                    const selected = workingConfig.global.library === libId;
                    return (
                      <div
                        key={libId}
                        role="button"
                        tabIndex={0}
                        onClick={() => handleSelectGlobalLibrary(libId)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleSelectGlobalLibrary(libId);
                          }
                        }}
                        className="cursor-pointer rounded-2xl p-4 transition-all"
                        style={{
                          backgroundColor: selected ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
                          border: `1.5px solid ${selected ? 'var(--restavo-accent)' : 'var(--restavo-border)'}`,
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                                {lib.name}
                              </span>
                              {selected && (
                                <span
                                  className="rounded-md px-1.5 py-0.5 text-[10px] font-bold"
                                  style={{
                                    backgroundColor: 'var(--restavo-accent)',
                                    color: 'var(--restavo-accent-contrast)',
                                  }}
                                >
                                  Активна
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                              {lib.totalIcons.toLocaleString('ru-RU')} иконок · {lib.styles.length}{' '}
                              {lib.styles.length === 1 ? 'стиль' : lib.styles.length < 5 ? 'стиля' : 'стилей'} ·{' '}
                              {lib.license}
                            </div>
                          </div>

                          <a
                            href={lib.website}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg opacity-65 hover:opacity-100"
                            style={{ backgroundColor: 'var(--restavo-surface)', color: 'var(--restavo-heading)' }}
                            aria-label={`Сайт ${lib.name}`}
                            title={`${lib.license}: ${lib.licenseNote}`}
                          >
                            <AppIcon name="externalLink" size={13} />
                          </a>
                        </div>

                        <p className="mt-2 text-[11.5px] leading-relaxed" style={{ color: 'var(--restavo-text)' }}>
                          {lib.description}
                        </p>

                        {/* Real SVG sample strip */}
                        <div
                          className="mt-3 flex items-center justify-between rounded-xl px-3 py-2"
                          style={{ backgroundColor: 'var(--restavo-surface)', color: 'var(--restavo-heading)' }}
                        >
                          {LIBRARY_PREVIEW_SAMPLE_IDS.map((sampleId) => {
                            const direct = stateBundle?.directIcons[`sample:${libId}:${sampleId}`];
                            return (
                              <span key={sampleId} className="flex h-6 w-6 items-center justify-center" title={sampleId}>
                                {direct ? (
                                  <SvgAstRenderer data={direct} width={18} height={18} />
                                ) : (
                                  <AppIcon name={sampleId} size={18} />
                                )}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Style Selector for Active Library */}
              <section className="restavo-surface p-5 space-y-3.5">
                <div>
                  <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    Стиль начертания — {activeLibDef.name}
                  </h3>
                  <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Выберите визуальный вариант внутри выбранной библиотеки.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {activeLibDef.styles.map((st) => {
                    const active = workingConfig.global.style === st.id;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => updateGlobal({ style: st.id })}
                        className="rounded-xl p-3 text-left transition-all"
                        style={{
                          backgroundColor: active ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
                          border: `1.5px solid ${active ? 'var(--restavo-accent)' : 'var(--restavo-border)'}`,
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                            {st.label}
                          </span>
                          <span className="text-[10px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                            {st.supportsStrokeWidth ? 'Штрих настр.' : st.isDuotone ? 'Duotone' : st.isFilled ? 'Заливка' : 'Фикс.'}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {st.description}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Global Parameters: Sizes, StrokeWidth, Color, Opacity, Fallback */}
              <section className="restavo-surface p-5 space-y-5">
                <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                  Глобальные параметры рендеринга
                </h3>

                {/* Size Scale XS - XL */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Шкала размеров по умолчанию (px)
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                    {(['xs', 'sm', 'md', 'lg', 'xl'] as IconSizeToken[]).map((tok) => (
                      <div
                        key={tok}
                        className="rounded-xl p-2.5 space-y-1.5"
                        style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold uppercase" style={{ color: 'var(--restavo-muted)' }}>
                            {tok}
                          </span>
                          <span className="font-mono-tabular text-[11px] font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                            {workingConfig.global.sizes[tok]}px
                          </span>
                        </div>
                        <NumericInput
                          min={10}
                          max={48}
                          value={workingConfig.global.sizes[tok]}
                          onChange={(e) => {
                            const val = Math.max(10, Math.min(48, Number(e.target.value) || 16));
                            updateGlobal({
                              sizes: { ...workingConfig.global.sizes, [tok]: val },
                            });
                          }}
                          className="h-8 w-full rounded-lg px-2 text-xs font-mono-tabular outline-none"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </div>

                {/* Stroke Width & Opacity */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div
                    className="rounded-xl p-3.5 space-y-2"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      opacity: strokeSupported ? 1 : 0.65,
                    }}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        Толщина штриха (strokeWidth)
                      </span>
                      <span className="font-mono-tabular font-bold" style={{ color: 'var(--restavo-accent)' }}>
                        {workingConfig.global.strokeWidth.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={2.5}
                      step={0.1}
                      disabled={!strokeSupported}
                      value={workingConfig.global.strokeWidth}
                      onChange={(e) => updateGlobal({ strokeWidth: Number(e.target.value) })}
                      className="w-full accent-[var(--restavo-accent)]"
                    />
                    {!strokeSupported && (
                      <div className="text-[11px]" style={{ color: '#D97706' }}>
                        Недоступно для {activeLibDef.shortName} · {workingConfig.global.style}: иконки этого стиля построены заливкой.
                      </div>
                    )}
                  </div>

                  <div
                    className="rounded-xl p-3.5 space-y-2"
                    style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        Непрозрачность иконок
                      </span>
                      <span className="font-mono-tabular font-bold" style={{ color: 'var(--restavo-accent)' }}>
                        {Math.round(workingConfig.global.opacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.4}
                      max={1}
                      step={0.05}
                      value={workingConfig.global.opacity}
                      onChange={(e) => updateGlobal({ opacity: Number(e.target.value) })}
                      className="w-full accent-[var(--restavo-accent)]"
                    />
                  </div>
                </div>

                {/* Color Mode & Fallback Library */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Глобальный режим цвета
                    </label>
                    <ThemedSelect
                      size="sm"
                      value={workingConfig.global.color.mode}
                      onChange={(val) =>
                        updateGlobal({
                          color: {
                            ...workingConfig.global.color,
                            mode: (val || 'inherit') as IconColorMode,
                          },
                        })
                      }
                      data={[
                        { value: 'inherit', label: 'Наследовать цвет элемента (рекомендуется)' },
                        { value: 'token', label: 'Токен темы (accent / heading / muted…)' },
                        { value: 'custom', label: 'Свой фиксированный HEX' },
                      ]}
                      allowDeselect={false}
                    />

                    {workingConfig.global.color.mode === 'token' && (
                      <ThemedSelect
                        size="sm"
                        value={workingConfig.global.color.token}
                        onChange={(val) =>
                          updateGlobal({
                            color: {
                              ...workingConfig.global.color,
                              token: (val || 'currentColor') as IconColorToken,
                            },
                          })
                        }
                        data={COLOR_TOKEN_OPTIONS}
                        allowDeselect={false}
                      />
                    )}

                    {workingConfig.global.color.mode === 'custom' && (
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={workingConfig.global.color.customColor || '#18181B'}
                          onChange={(e) =>
                            updateGlobal({
                              color: { ...workingConfig.global.color, customColor: e.target.value },
                            })
                          }
                          className="h-9 w-12 cursor-pointer rounded-lg border-0 bg-transparent"
                        />
                        <input
                          type="text"
                          value={workingConfig.global.color.customColor}
                          onChange={(e) =>
                            updateGlobal({
                              color: { ...workingConfig.global.color, customColor: e.target.value },
                            })
                          }
                          className="h-9 flex-1 rounded-xl px-3 font-mono text-xs outline-none"
                          style={{
                            backgroundColor: 'var(--restavo-section)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        />
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <label className="block text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Резервная библиотека (Fallback)
                    </label>
                    <ThemedSelect
                      size="sm"
                      value={workingConfig.global.fallbackLibrary}
                      onChange={(val) =>
                        updateGlobal({ fallbackLibrary: (val || 'lucide') as IconLibraryId })
                      }
                      data={ICON_LIBRARY_IDS.map((id) => ({
                        value: id,
                        label: `${ICON_LIBRARIES[id].name} (${ICON_LIBRARIES[id].license})`,
                      }))}
                      allowDeselect={false}
                    />
                    <p className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      Используется автоматически, если конкретная иконка отсутствует в основной библиотеке.
                    </p>
                  </div>
                </div>
              </section>
            </>
          )}

          {/* ==================== TAB 2: SCOPES (AREAS & SECTIONS) ==================== */}
          {activeTab === 'scopes' && (
            <>
              <section className="restavo-surface p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    Области приложения (Areas)
                  </h3>
                  <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Например, оставьте Solar Linear для админки, а клиентскую витрину переключите на Phosphor Duotone.
                  </p>
                </div>

                <div className="space-y-3">
                  {ICON_AREAS_META.map((area) => {
                    const ov = workingConfig.areas[area.id] ?? { inherit: true };
                    const libId = ov.library ?? workingConfig.global.library;
                    const libDef = ICON_LIBRARIES[libId];
                    return (
                      <div
                        key={area.id}
                        className="rounded-2xl p-4 space-y-3"
                        style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                                {area.label}
                              </span>
                              {!area.activeInApp && (
                                <span
                                  className="rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                                  style={{ backgroundColor: 'var(--restavo-surface)', color: 'var(--restavo-muted)' }}
                                >
                                  API-профиль
                                </span>
                              )}
                            </div>
                            <p className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                              {area.description}
                            </p>
                          </div>

                          <Switch
                            size="xs"
                            label="Наследовать глобальные"
                            checked={ov.inherit}
                            onChange={(e) => updateAreaScope(area.id, { inherit: e.currentTarget.checked })}
                          />
                        </div>

                        {!ov.inherit && (
                          <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
                            <ThemedSelect
                              size="xs"
                              value={libId}
                              onChange={(val) =>
                                val && updateAreaScope(area.id, { library: val as IconLibraryId })
                              }
                              data={ICON_LIBRARY_IDS.map((id) => ({
                                value: id,
                                label: ICON_LIBRARIES[id].name,
                              }))}
                              allowDeselect={false}
                            />
                            <ThemedSelect
                              size="xs"
                              value={ov.style ?? libDef.defaultStyle}
                              onChange={(val) =>
                                val && updateAreaScope(area.id, { style: val as IconStyleId })
                              }
                              data={libDef.styles.map((s) => ({ value: s.id, label: s.label }))}
                              allowDeselect={false}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="restavo-surface p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    Разделы интерфейса (Sections)
                  </h3>
                  <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Точечные правила для шапки, мобильного нижнего меню, корзины, карточек товаров и подвала.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {ICON_SECTIONS_META.map((sec) => {
                    const ov = workingConfig.sections[sec.id] ?? { inherit: true };
                    const libId = ov.library ?? workingConfig.global.library;
                    const libDef = ICON_LIBRARIES[libId];
                    return (
                      <div
                        key={sec.id}
                        className="rounded-xl p-3.5 space-y-2.5"
                        style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                              {sec.label}
                            </div>
                            <div className="text-[11px] leading-snug" style={{ color: 'var(--restavo-muted)' }}>
                              {sec.description}
                            </div>
                          </div>
                          <Switch
                            size="xs"
                            aria-label={`Наследовать для ${sec.label}`}
                            checked={ov.inherit}
                            onChange={(e) => updateSectionScope(sec.id, { inherit: e.currentTarget.checked })}
                          />
                        </div>

                        {!ov.inherit && (
                          <div className="grid grid-cols-2 gap-2 pt-1">
                            <ThemedSelect
                              size="xs"
                              value={libId}
                              onChange={(val) =>
                                val && updateSectionScope(sec.id, { library: val as IconLibraryId })
                              }
                              data={ICON_LIBRARY_IDS.map((id) => ({
                                value: id,
                                label: ICON_LIBRARIES[id].shortName,
                              }))}
                              allowDeselect={false}
                            />
                            <ThemedSelect
                              size="xs"
                              value={ov.style ?? libDef.defaultStyle}
                              onChange={(val) =>
                                val && updateSectionScope(sec.id, { style: val as IconStyleId })
                              }
                              data={libDef.styles.map((s) => ({ value: s.id, label: s.label }))}
                              allowDeselect={false}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            </>
          )}

          {/* ==================== TAB 3: INDIVIDUAL OVERRIDES ==================== */}
          {activeTab === 'overrides' && (
            <section className="restavo-surface p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div
                  className="flex h-10 min-w-[220px] flex-1 items-center gap-2 rounded-xl px-3"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                >
                  <AppIcon name="search" size={15} style={{ color: 'var(--restavo-muted)' }} />
                  <input
                    type="text"
                    value={overrideSearch}
                    onChange={(e) => setOverrideSearch(e.target.value)}
                    placeholder="Поиск по названию, ID или ключевым словам…"
                    className="w-full bg-transparent text-xs outline-none"
                    style={{ color: 'var(--restavo-heading)' }}
                  />
                </div>

                <div className="w-48">
                  <ThemedSelect
                    size="sm"
                    value={overrideCategory}
                    onChange={(val) => setOverrideCategory(val || 'all')}
                    data={SEMANTIC_CATEGORIES.map((c) => ({ value: c.id, label: c.label }))}
                    allowDeselect={false}
                  />
                </div>

                <Switch
                  size="xs"
                  label="Только изменённые"
                  checked={onlyOverridden}
                  onChange={(e) => setOnlyOverridden(e.currentTarget.checked)}
                />
              </div>

              <div className="space-y-2">
                {filteredSemanticIcons.map((def) => {
                  const ov = workingConfig.overrides[def.id];
                  const resolved = previewBundle?.resolved[`default::${def.id}`];
                  const isStyleOpen = editingStyleTarget === def.id;

                  return (
                    <div
                      key={def.id}
                      className="rounded-xl p-3 transition-colors"
                      style={{
                        backgroundColor: ov ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
                        border: `1px solid ${ov ? 'var(--restavo-accent)' : 'var(--restavo-border)'}`,
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <div
                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                            style={{
                              backgroundColor: 'var(--restavo-surface)',
                              border: '1px solid var(--restavo-border)',
                              color: ov?.color || 'var(--restavo-heading)',
                            }}
                          >
                            {resolved ? (
                              <SvgAstRenderer
                                data={resolved.svgData}
                                width={20}
                                height={20}
                                strokeWidthOverride={
                                  resolved.supportsStrokeWidth
                                    ? ov?.strokeWidth ?? workingConfig.global.strokeWidth
                                    : undefined
                                }
                              />
                            ) : (
                              <AppIcon name={def.id} size={20} />
                            )}
                          </div>

                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                                {def.label}
                              </span>
                              <code
                                className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                                style={{ backgroundColor: 'var(--restavo-surface)', color: 'var(--restavo-muted)' }}
                              >
                                {def.id}
                              </code>
                              {resolved && (
                                <span
                                  className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                                  style={{
                                    backgroundColor: ov ? 'var(--restavo-accent)' : 'var(--restavo-surface)',
                                    color: ov ? 'var(--restavo-accent-contrast)' : 'var(--restavo-muted)',
                                  }}
                                >
                                  {APPLIED_LEVEL_LABELS[resolved.appliedLevel] ?? resolved.appliedLevel}
                                </span>
                              )}
                            </div>
                            <div className="truncate text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                              {def.description}
                              {resolved ? ` · ${resolved.resolvedKey}` : ''}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPickerTarget(def.id)}
                            className="h-8 rounded-lg px-2.5 text-xs font-semibold"
                            style={{
                              backgroundColor: 'var(--restavo-surface)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-heading)',
                            }}
                          >
                            Заменить
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingStyleTarget(isStyleOpen ? null : def.id)}
                            className="h-8 rounded-lg px-2.5 text-xs font-medium"
                            style={{
                              backgroundColor: isStyleOpen ? 'var(--restavo-accent)' : 'var(--restavo-surface)',
                              border: '1px solid var(--restavo-border)',
                              color: isStyleOpen ? 'var(--restavo-accent-contrast)' : 'var(--restavo-muted)',
                            }}
                          >
                            Параметры
                          </button>
                          {ov && (
                            <button
                              type="button"
                              onClick={() => setItemOverride(def.id, null)}
                              aria-label={`Сбросить ${def.label}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg"
                              style={{
                                backgroundColor: 'var(--restavo-surface)',
                                border: '1px solid var(--restavo-border)',
                                color: '#DC2626',
                              }}
                            >
                              <AppIcon name="restart" size={13} />
                            </button>
                          )}
                        </div>
                      </div>

                      {isStyleOpen && (
                        <div
                          className="mt-3 grid grid-cols-2 gap-3 rounded-xl p-3 sm:grid-cols-4"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                          }}
                        >
                          <div className="space-y-1">
                            <label className="text-[10px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                              Свой цвет (HEX / пусто)
                            </label>
                            <div className="flex items-center gap-1.5">
                              <input
                                type="color"
                                value={ov?.color && ov.color.startsWith('#') ? ov.color : '#18181B'}
                                onChange={(e) =>
                                  setItemOverride(def.id, {
                                    source: ov?.source ?? 'library',
                                    ...ov,
                                    color: e.target.value,
                                  })
                                }
                                className="h-7 w-7 cursor-pointer rounded border-0 bg-transparent"
                              />
                              <input
                                type="text"
                                placeholder="inherit"
                                value={ov?.color ?? ''}
                                onChange={(e) =>
                                  setItemOverride(def.id, {
                                    source: ov?.source ?? 'library',
                                    ...ov,
                                    color: e.target.value || undefined,
                                  })
                                }
                                className="h-7 w-full rounded-lg px-2 font-mono text-[11px] outline-none"
                                style={{
                                  backgroundColor: 'var(--restavo-section)',
                                  color: 'var(--restavo-heading)',
                                }}
                              />
                            </div>
                          </div>

                          <div className="space-y-1">
                            <label className="text-[10px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                              Поворот (deg)
                            </label>
                            <ThemedSelect
                              size="xs"
                              value={String(ov?.rotate ?? 0)}
                              onChange={(val) =>
                                setItemOverride(def.id, {
                                  source: ov?.source ?? 'library',
                                  ...ov,
                                  rotate: (Number(val) as 0 | 90 | 180 | 270) || 0,
                                })
                              }
                              data={[
                                { value: '0', label: '0°' },
                                { value: '90', label: '90°' },
                                { value: '180', label: '180°' },
                                { value: '270', label: '270°' },
                              ]}
                              allowDeselect={false}
                            />
                          </div>

                          <div className="space-y-1">
                            <label className="text-[10px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                              Непрозрачность ({Math.round((ov?.opacity ?? 1) * 100)}%)
                            </label>
                            <input
                              type="range"
                              min={0.3}
                              max={1}
                              step={0.05}
                              value={ov?.opacity ?? 1}
                              onChange={(e) =>
                                setItemOverride(def.id, {
                                  source: ov?.source ?? 'library',
                                  ...ov,
                                  opacity: Number(e.target.value),
                                })
                              }
                              className="w-full accent-[var(--restavo-accent)]"
                            />
                          </div>

                          <div className="flex flex-col justify-center gap-1.5">
                            <Switch
                              size="xs"
                              label="Отразить по гориз."
                              checked={Boolean(ov?.flipHorizontal)}
                              onChange={(e) =>
                                setItemOverride(def.id, {
                                  source: ov?.source ?? 'library',
                                  ...ov,
                                  flipHorizontal: e.currentTarget.checked,
                                })
                              }
                            />
                            <Switch
                              size="xs"
                              label="Отразить по верт."
                              checked={Boolean(ov?.flipVertical)}
                              onChange={(e) =>
                                setItemOverride(def.id, {
                                  source: ov?.source ?? 'library',
                                  ...ov,
                                  flipVertical: e.currentTarget.checked,
                                })
                              }
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* ==================== TAB 4: CUSTOM SVG ==================== */}
          {activeTab === 'custom' && (
            <>
              <section className="restavo-surface p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                      {editingCustomId ? 'Редактирование пользовательской SVG' : 'Загрузка пользовательской SVG-иконки'}
                    </h3>
                    <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      Серверная санитизация удаляет любые скрипты, обработчики событий и внешние ссылки (лимит 32 КБ).
                    </p>
                  </div>
                  {editingCustomId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCustomId(null);
                        setCustomName('');
                        setCustomSlug('');
                        setCustomDesc('');
                        setCustomSvgCode('');
                      }}
                      className="text-xs font-semibold"
                      style={{ color: 'var(--restavo-muted)' }}
                    >
                      Отменить редактирование
                    </button>
                  )}
                </div>

                <form onSubmit={handleSubmitCustomSvg} className="space-y-3.5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        Название *
                      </label>
                      <input
                        type="text"
                        required
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        placeholder="Например: Фирменный пакет"
                        className="h-10 w-full rounded-xl px-3 text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-section)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        Идентификатор (slug, необязательно)
                      </label>
                      <input
                        type="text"
                        disabled={Boolean(editingCustomId)}
                        value={customSlug}
                        onChange={(e) => setCustomSlug(e.target.value)}
                        placeholder="brand-bag"
                        className="h-10 w-full rounded-xl px-3 font-mono text-xs outline-none disabled:opacity-60"
                        style={{
                          backgroundColor: 'var(--restavo-section)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Описание
                    </label>
                    <input
                      type="text"
                      value={customDesc}
                      onChange={(e) => setCustomDesc(e.target.value)}
                      placeholder="Краткое пояснение для команды"
                      className="h-10 w-full rounded-xl px-3 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        SVG-код или файл (.svg) {!editingCustomId && '*'}
                      </label>
                      <button
                        type="button"
                        onClick={() => svgFileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                        style={{
                          backgroundColor: 'var(--restavo-accent-soft)',
                          color: 'var(--restavo-accent)',
                        }}
                      >
                        <AppIcon name="upload" size={12} />
                        <span>Выбрать .svg файл</span>
                      </button>
                      <input
                        ref={svgFileInputRef}
                        type="file"
                        accept=".svg,image/svg+xml"
                        className="sr-only"
                        onChange={(e) => void handleSvgFileSelected(e.target.files?.[0])}
                      />
                    </div>

                    <textarea
                      rows={4}
                      required={!editingCustomId}
                      value={customSvgCode}
                      onChange={(e) => setCustomSvgCode(e.target.value)}
                      placeholder='<svg viewBox="0 0 24 24" fill="none"><path d="..." stroke="currentColor" stroke-width="2"/></svg>'
                      className="w-full rounded-xl p-3 font-mono text-[11px] outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>

                  <Switch
                    size="xs"
                    label="Автоматически адаптировать цвет под тему (заменить цвета на currentColor)"
                    checked={customAdaptColor}
                    onChange={(e) => setCustomAdaptColor(e.currentTarget.checked)}
                  />

                  {customError && (
                    <div className="rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600">
                      {customError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={customSubmitting}
                    className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--restavo-accent)',
                      color: 'var(--restavo-accent-contrast)',
                    }}
                  >
                    <AppIcon name="save" size={14} />
                    <span>
                      {customSubmitting
                        ? 'Проверка и сохранение…'
                        : editingCustomId
                          ? 'Сохранить изменения SVG'
                          : 'Проверить и загрузить SVG'}
                    </span>
                  </button>
                </form>
              </section>

              {/* Saved Custom SVGs Gallery */}
              <section className="restavo-surface p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    Библиотека пользовательских SVG ({customIcons.length})
                  </h3>
                  <div
                    className="flex h-9 w-60 items-center gap-2 rounded-xl px-3"
                    style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                  >
                    <AppIcon name="search" size={14} style={{ color: 'var(--restavo-muted)' }} />
                    <input
                      type="text"
                      value={customSearch}
                      onChange={(e) => setCustomSearch(e.target.value)}
                      placeholder="Поиск своих SVG…"
                      className="w-full bg-transparent text-xs outline-none"
                      style={{ color: 'var(--restavo-heading)' }}
                    />
                  </div>
                </div>

                {filteredCustomIcons.length === 0 ? (
                  <div
                    className="rounded-2xl py-10 text-center text-xs"
                    style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
                  >
                    Пока нет загруженных пользовательских SVG.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {filteredCustomIcons.map((ci) => {
                      const usedBy = customUsageMap.get(ci.id) ?? [];
                      return (
                        <div
                          key={ci.id}
                          className="rounded-xl p-3.5 space-y-2.5"
                          style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="flex gap-1">
                                <span
                                  className="flex h-10 w-10 items-center justify-center rounded-lg border"
                                  style={{ backgroundColor: '#FFFFFF', color: '#18181B', borderColor: 'rgba(0,0,0,0.08)' }}
                                >
                                  <SvgAstRenderer data={ci.svgData} width={22} height={22} />
                                </span>
                                <span
                                  className="flex h-10 w-10 items-center justify-center rounded-lg border"
                                  style={{ backgroundColor: '#18181B', color: '#F8FAFC', borderColor: 'rgba(255,255,255,0.1)' }}
                                >
                                  <SvgAstRenderer data={ci.svgData} width={22} height={22} />
                                </span>
                              </div>
                              <div className="min-w-0">
                                <div className="truncate text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                                  {ci.name}
                                </div>
                                <div className="truncate font-mono text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                                  custom:{ci.slug} · {(ci.byteSize / 1024).toFixed(1)} КБ
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCustomId(ci.id);
                                  setCustomName(ci.name);
                                  setCustomSlug(ci.slug);
                                  setCustomDesc(ci.description);
                                  setCustomAdaptColor(ci.adaptColor);
                                  setCustomSvgCode('');
                                }}
                                className="rounded-lg px-2 py-1 text-[11px] font-semibold"
                                style={{
                                  backgroundColor: 'var(--restavo-surface)',
                                  border: '1px solid var(--restavo-border)',
                                  color: 'var(--restavo-heading)',
                                }}
                              >
                                Изм.
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteCustomSvg(ci)}
                                aria-label={`Удалить ${ci.name}`}
                                className="flex h-7 w-7 items-center justify-center rounded-lg"
                                style={{
                                  backgroundColor: 'var(--restavo-surface)',
                                  border: '1px solid var(--restavo-border)',
                                  color: '#DC2626',
                                }}
                              >
                                <AppIcon name="delete" size={13} />
                              </button>
                            </div>
                          </div>

                          {usedBy.length > 0 && (
                            <div
                              className="rounded-lg px-2.5 py-1.5 text-[11px]"
                              style={{ backgroundColor: 'rgba(217, 119, 6, 0.1)', color: '#D97706' }}
                            >
                              Используется в: {usedBy.join(', ')}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}

          {/* ==================== TAB 5: DIAGNOSTICS & REVISIONS ==================== */}
          {activeTab === 'diagnostics' && (
            <>
              <section className="restavo-surface p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                      Диагностика системы иконок
                    </h3>
                    <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      Проверка покрытия всех 8 локальных библиотек, неиспользуемых SVG и состояния серверного кэша.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={diagLoading}
                    onClick={() => void runDiagnosticsCheck()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
                    style={{
                      backgroundColor: 'var(--restavo-accent)',
                      color: 'var(--restavo-accent-contrast)',
                    }}
                  >
                    <AppIcon name="refresh" size={13} className={diagLoading ? 'animate-spin' : ''} />
                    <span>Перепроверить</span>
                  </button>
                </div>

                {diagnostics && (
                  <>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {[
                        { label: 'Семантических иконок', val: diagnostics.registeredSemanticCount },
                        { label: 'Локальных библиотек', val: diagnostics.supportedLibrariesCount },
                        { label: 'Переопределений', val: diagnostics.overridesCount },
                        { label: 'Своих SVG', val: diagnostics.customSvgCount },
                        { label: 'Fallback-срабатываний', val: diagnostics.fallbackUsedCount },
                        { label: 'Записей в кэше', val: diagnostics.cacheStatus.cachedBundleEntries },
                      ].map((kpi) => (
                        <div
                          key={kpi.label}
                          className="rounded-xl p-3"
                          style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                        >
                          <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            {kpi.label}
                          </div>
                          <div className="font-mono-tabular mt-1 text-lg font-bold" style={{ color: 'var(--restavo-heading)' }}>
                            {kpi.val}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Library Coverage */}
                    <div className="space-y-2">
                      <div className="text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                        Покрытие системного каталога по библиотекам
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {diagnostics.libraryCoverage.map((cov) => (
                          <div
                            key={cov.library}
                            className="rounded-xl p-3 space-y-1.5"
                            style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                          >
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                                {cov.name}
                              </span>
                              <span className="font-mono-tabular font-bold" style={{ color: '#059669' }}>
                                {cov.coveragePercent}% ({cov.mappedCount}/{cov.totalSemanticCount})
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/10">
                              <div
                                className="h-full rounded-full"
                                style={{ width: `${cov.coveragePercent}%`, backgroundColor: '#10B981' }}
                              />
                            </div>
                            <div className="text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                              Всего в коллекции: {cov.totalCollectionIcons.toLocaleString('ru-RU')}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Issues List */}
                    <div className="space-y-2">
                      <div className="text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                        Предупреждения и рекомендации ({diagnostics.issues.length})
                      </div>
                      {diagnostics.issues.length === 0 ? (
                        <div
                          className="flex items-center gap-2 rounded-xl px-3.5 py-3 text-xs font-semibold"
                          style={{ backgroundColor: 'rgba(16, 185, 129, 0.12)', color: '#059669' }}
                        >
                          <AppIcon name="check" size={16} />
                          <span>Проблем не обнаружено: все иконки разрешаются локально с 100% покрытием.</span>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {diagnostics.issues.map((iss, idx) => (
                            <div
                              key={`${iss.code}-${idx}`}
                              className="rounded-xl p-3 text-xs"
                              style={{
                                backgroundColor:
                                  iss.severity === 'error'
                                    ? 'rgba(220,38,38,0.1)'
                                    : iss.severity === 'warning'
                                      ? 'rgba(217,119,6,0.1)'
                                      : 'var(--restavo-section)',
                                border: '1px solid var(--restavo-border)',
                              }}
                            >
                              <div className="font-bold" style={{ color: 'var(--restavo-heading)' }}>
                                {iss.title}
                              </div>
                              <div className="mt-0.5" style={{ color: 'var(--restavo-text)' }}>
                                {iss.description}
                              </div>
                              <div className="mt-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                                Рекомендация: {iss.suggestion}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </section>

              {/* Export Options & Revisions History */}
              <section className="restavo-surface p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    Экспорт / Импорт JSON и история версий
                  </h3>
                  <Switch
                    size="xs"
                    label="Включать свои SVG в экспорт"
                    checked={exportIncludeCustom}
                    onChange={(e) => setExportIncludeCustom(e.currentTarget.checked)}
                  />
                </div>

                <div className="space-y-2">
                  {revisions.length === 0 ? (
                    <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      История публикаций пока пуста. Опубликуйте конфигурацию, чтобы создать первую ревизию.
                    </div>
                  ) : (
                    revisions.map((rev) => (
                      <div
                        key={rev.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs"
                        style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono-tabular font-bold" style={{ color: 'var(--restavo-accent)' }}>
                              v{rev.version}
                            </span>
                            <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                              {rev.note}
                            </span>
                          </div>
                          <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            {rev.actorName} · {new Date(rev.createdAt).toLocaleString('ru-RU')}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={publishing}
                          onClick={() => void handleRevertRevision(rev.id)}
                          className="h-8 rounded-lg px-3 text-xs font-semibold"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        >
                          Откатить
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </>
          )}
        </div>

        {/* ==================== RIGHT COLUMN: ISOLATED LIVE PREVIEW ==================== */}
        <aside className="xl:col-span-4">
          <div className="sticky top-[76px] space-y-3">
            <div className="restavo-surface p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    Live Preview (изолированный)
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    {previewLoading ? 'Обновляем SVG-бандл…' : `${activeLibDef.shortName} · ${workingConfig.global.style}`}
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setPreviewTheme((t) => (t === 'light' ? 'dark' : 'light'))}
                    aria-label="Переключить тему предпросмотра"
                    className="flex h-8 w-8 items-center justify-center rounded-lg"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  >
                    <AppIcon name={previewTheme === 'dark' ? 'sun' : 'moon'} size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewDevice((d) => (d === 'desktop' ? 'phone' : 'desktop'))}
                    aria-label="Переключить режим экрана"
                    className="flex h-8 w-8 items-center justify-center rounded-lg"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  >
                    <AppIcon name={previewDevice === 'phone' ? 'monitor' : 'smartphone'} size={15} />
                  </button>
                </div>
              </div>

              {/* Isolated IconProvider so preview never mutates global icons */}
              <IconProvider previewBundle={previewBundle} defaultArea="storefront">
                <div
                  className={`mx-auto overflow-hidden rounded-2xl transition-all ${
                    previewDevice === 'phone' ? 'max-w-[300px]' : 'w-full'
                  }`}
                  style={{
                    backgroundColor: previewBg,
                    border: `1px solid ${previewBorder}`,
                    color: previewHeading,
                  }}
                >
                  {/* Mini Storefront Header */}
                  <IconScope section="header">
                    <div
                      className="flex items-center justify-between px-3.5 py-2.5"
                      style={{ backgroundColor: previewSurface, borderBottom: `1px solid ${previewBorder}` }}
                    >
                      <div className="flex items-center gap-2 text-xs font-bold">
                        <AppIcon name="utensils" size={16} style={{ color: '#E85D2A' }} />
                        <span>Kuro &amp; Rice</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <AppIcon name="search" size={15} style={{ color: previewMuted }} />
                        <AppIcon name="favorites" size={15} style={{ color: previewMuted }} />
                        {previewDevice === 'desktop' && (
                          <span
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold text-white"
                            style={{ backgroundColor: '#E85D2A' }}
                          >
                            <AppIcon name="bag" size={12} />
                            1 290 ₽
                          </span>
                        )}
                      </div>
                    </div>
                  </IconScope>

                  {/* Body Preview Blocks */}
                  <div className="space-y-2.5 p-3">
                    {/* Search Input */}
                    <IconScope section="forms">
                      <div
                        className="flex h-8 items-center gap-2 rounded-xl px-2.5 text-[11px]"
                        style={{ backgroundColor: previewMutedBg, color: previewMuted }}
                      >
                        <AppIcon name="search" size={14} />
                        <span>Поиск роллов и сетов…</span>
                      </div>
                    </IconScope>

                    {/* Product Card Snippet */}
                    <IconScope section="productCard">
                      <div
                        className="flex items-center justify-between gap-2 rounded-xl p-2.5"
                        style={{ backgroundColor: previewSurface, border: `1px solid ${previewBorder}` }}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1 text-[11px] font-bold">
                            <AppIcon name="fire" size={13} style={{ color: '#E85D2A' }} />
                            <span className="truncate">Филадельфия с тунцом</span>
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-[10px]" style={{ color: previewMuted }}>
                            <span className="inline-flex items-center gap-0.5">
                              <AppIcon name="clock" size={11} /> 25 мин
                            </span>
                            <span className="inline-flex items-center gap-0.5">
                              <AppIcon name="star" size={11} style={{ color: '#F59E0B' }} /> 4.9
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className="flex h-7 w-7 items-center justify-center rounded-full"
                            style={{ backgroundColor: previewMutedBg, color: previewMuted }}
                          >
                            <AppIcon name="favorites" size={14} />
                          </span>
                          <span
                            className="flex h-7 w-7 items-center justify-center rounded-full text-white"
                            style={{ backgroundColor: '#E85D2A' }}
                          >
                            <AppIcon name="plus" size={14} />
                          </span>
                        </div>
                      </div>
                    </IconScope>

                    {/* Delivery & Checkout Strip */}
                    <IconScope section="checkout">
                      <div className="grid grid-cols-2 gap-2 text-[10px] font-semibold">
                        <div
                          className="flex items-center gap-1.5 rounded-xl px-2.5 py-2"
                          style={{ backgroundColor: previewSurface, border: `1px solid ${previewBorder}` }}
                        >
                          <AppIcon name="delivery" size={14} style={{ color: '#E85D2A' }} />
                          <span>Доставка</span>
                        </div>
                        <div
                          className="flex items-center gap-1.5 rounded-xl px-2.5 py-2"
                          style={{ backgroundColor: previewSurface, border: `1px solid ${previewBorder}` }}
                        >
                          <AppIcon name="location" size={14} style={{ color: '#E85D2A' }} />
                          <span>ул. Марата, 24</span>
                        </div>
                      </div>
                    </IconScope>

                    {/* Status Alerts Row */}
                    <IconScope section="notifications">
                      <div className="grid grid-cols-4 gap-1.5">
                        {[
                          { name: 'check' as const, color: '#10B981' },
                          { name: 'warning' as const, color: '#F59E0B' },
                          { name: 'error' as const, color: '#EF4444' },
                          { name: 'info' as const, color: '#3B82F6' },
                        ].map((st) => (
                          <div
                            key={st.name}
                            className="flex h-8 items-center justify-center rounded-lg"
                            style={{ backgroundColor: previewSurface, border: `1px solid ${previewBorder}`, color: st.color }}
                          >
                            <AppIcon name={st.name} size={16} />
                          </div>
                        ))}
                      </div>
                    </IconScope>

                    {/* Admin Area Snippet */}
                    <IconScope area="admin" section="adminNav">
                      <div
                        className="flex items-center justify-between rounded-xl px-2.5 py-2"
                        style={{ backgroundColor: previewMutedBg, color: previewHeading }}
                      >
                        <span className="text-[10px] font-semibold" style={{ color: previewMuted }}>
                          Админка:
                        </span>
                        <div className="flex items-center gap-2.5">
                          <AppIcon name="orders" size={15} />
                          <AppIcon name="analytics" size={15} />
                          <AppIcon name="settings" size={15} />
                          <AppIcon name="shield" size={15} />
                        </div>
                      </div>
                    </IconScope>
                  </div>

                  {/* Mobile Bottom Nav inside Phone Preview */}
                  {previewDevice === 'phone' && (
                    <IconScope section="bottomNav">
                      <div
                        className="grid grid-cols-5 px-1 py-2 text-center text-[9px] font-semibold"
                        style={{ backgroundColor: previewSurface, borderTop: `1px solid ${previewBorder}` }}
                      >
                        {(
                          [
                            { name: 'home' as const, label: 'Главная', active: true },
                            { name: 'utensils' as const, label: 'Меню' },
                            { name: 'discount' as const, label: 'Акции' },
                            { name: 'bag' as const, label: 'Корзина' },
                            { name: 'profile' as const, label: 'Профиль' },
                          ] as const
                        ).map((item) => (
                          <div
                            key={item.label}
                            className="flex flex-col items-center gap-0.5"
                            style={{ color: 'active' in item && item.active ? '#E85D2A' : previewMuted }}
                          >
                            <AppIcon name={item.name} size={16} />
                            <span>{item.label}</span>
                          </div>
                        ))}
                      </div>
                    </IconScope>
                  )}
                </div>
              </IconProvider>
            </div>
          </div>
        </aside>
      </div>

      {/* ==================== STICKY BOTTOM ACTION BAR ==================== */}
      <div
        className="sticky bottom-16 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 shadow-lg backdrop-blur-md lg:bottom-4"
        style={{
          backgroundColor: 'var(--restavo-surface)',
          border: '1px solid var(--restavo-border)',
        }}
      >
        <div className="flex items-center gap-2 text-xs">
          <span
            className="h-2.5 w-2.5 rounded-full"
            style={{ backgroundColor: isDirty ? '#F59E0B' : '#10B981' }}
          />
          <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            {isDirty
              ? 'Черновик изменён — нажмите «Опубликовать», чтобы обновить витрину'
              : `Синхронизировано с витриной (v${publishedConfig.configVersion})`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setConfirmResetOpen(true)}
            className="h-9 rounded-xl px-3 text-xs font-medium"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: '#DC2626',
            }}
          >
            Сбросить к заводским
          </button>

          {isDirty && (
            <button
              type="button"
              onClick={() => void handleDiscard()}
              className="h-9 rounded-xl px-3 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              Отменить
            </button>
          )}

          <button
            type="button"
            disabled={savingDraft || !isDirty}
            onClick={() => void handleSaveDraft()}
            className="h-9 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-45"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            {savingDraft ? 'Сохраняем…' : 'Сохранить черновик'}
          </button>

          <button
            type="button"
            disabled={publishing}
            onClick={() => void handlePublish()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-bold disabled:opacity-50"
            style={{
              backgroundColor: 'var(--restavo-accent)',
              color: 'var(--restavo-accent-contrast)',
            }}
          >
            <AppIcon name="check" size={14} />
            <span>{publishing ? 'Публикуем…' : 'Опубликовать'}</span>
          </button>
        </div>
      </div>

      {/* Reusable Icon Picker Modal */}
      <IconPickerModal
        opened={Boolean(pickerTarget)}
        onClose={() => setPickerTarget(null)}
        title={
          pickerTarget
            ? `Выбор иконки для «${SEMANTIC_ICON_REGISTRY[pickerTarget].label}» (${pickerTarget})`
            : 'Выбор иконки'
        }
        initialLibrary={workingConfig.global.library}
        customIcons={customIcons}
        onSelect={handlePickerSelect}
      />

      {/* Reset Factory Confirmation Modal */}
      <Modal
        opened={confirmResetOpen}
        onClose={() => setConfirmResetOpen(false)}
        title="Сбросить систему иконок к заводской?"
        size="sm"
        centered
      >
        <div className="space-y-4 text-xs" style={{ color: 'var(--restavo-text)' }}>
          <p>
            Будет восстановлена стандартная конфигурация <strong>Solar Icons · Linear</strong>, а настройки разделов и индивидуальные переопределения будут очищены. Пользовательские SVG-файлы останутся в библиотеке.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmResetOpen(false)}
              className="h-9 rounded-xl px-3.5 font-semibold"
              style={{
                backgroundColor: 'var(--restavo-section)',
                color: 'var(--restavo-heading)',
              }}
            >
              Отмена
            </button>
            <button
              type="button"
              disabled={resetting}
              onClick={() => void handleResetFactory()}
              className="h-9 rounded-xl px-4 font-bold text-white"
              style={{ backgroundColor: '#DC2626' }}
            >
              {resetting ? 'Сброс…' : 'Да, сбросить'}
            </button>
          </div>
        </div>
      </Modal>

      {/* JSON Import Modal with Preview Diff */}
      <Modal
        opened={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title="Импорт конфигурации иконок (JSON)"
        size="lg"
        centered
      >
        <div className="space-y-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl p-1" style={{ backgroundColor: 'var(--restavo-section)' }}>
              {(
                [
                  { id: 'replace', label: 'Полная замена' },
                  { id: 'merge', label: 'Объединить с текущей' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setImportMode(m.id);
                    if (importRawJson.trim()) void handlePreviewImport(importRawJson, m.id);
                  }}
                  className="rounded-lg px-3 py-1.5 font-semibold"
                  style={{
                    backgroundColor: importMode === m.id ? 'var(--restavo-surface)' : 'transparent',
                    color: importMode === m.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => importFileRef.current?.click()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 font-semibold"
              style={{
                backgroundColor: 'var(--restavo-accent-soft)',
                color: 'var(--restavo-accent)',
              }}
            >
              <AppIcon name="upload" size={13} />
              <span>Загрузить .json</span>
            </button>
            <input
              ref={importFileRef}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const txt = await file.text();
                setImportRawJson(txt);
                void handlePreviewImport(txt, importMode);
              }}
            />
          </div>

          <textarea
            rows={6}
            value={importRawJson}
            onChange={(e) => setImportRawJson(e.target.value)}
            placeholder='Вставьте JSON из экспорта (формат "restavo-icons-v1")…'
            className="w-full rounded-xl p-3 font-mono text-[11px] outline-none"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          />

          <div className="flex justify-end">
            <button
              type="button"
              disabled={importBusy || !importRawJson.trim()}
              onClick={() => void handlePreviewImport(importRawJson, importMode)}
              className="h-8 rounded-lg px-3 font-semibold disabled:opacity-40"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              Проверить изменения
            </button>
          </div>

          {importError && (
            <div className="rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-600">{importError}</div>
          )}

          {importPreview && (
            <div
              className="space-y-1.5 rounded-xl p-3"
              style={{ backgroundColor: 'rgba(16, 185, 129, 0.1)', color: 'var(--restavo-heading)' }}
            >
              <div className="font-bold" style={{ color: '#059669' }}>
                Проверка пройдена — будут применены изменения:
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                {importPreview.summary.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
                {importPreview.customIconsToImportCount > 0 && (
                  <li>Пользовательских SVG к импорту: {importPreview.customIconsToImportCount}</li>
                )}
              </ul>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setImportModalOpen(false)}
              className="h-9 rounded-xl px-3.5 font-semibold"
              style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-heading)' }}
            >
              Отмена
            </button>
            <button
              type="button"
              disabled={!importPreview || importBusy}
              onClick={() => void handleApplyImport()}
              className="h-9 rounded-xl px-4 font-bold disabled:opacity-40"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {importBusy ? 'Применяем…' : 'Импортировать и опубликовать'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
