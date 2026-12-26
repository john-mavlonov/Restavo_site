import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Switch } from '@mantine/core';
import { AppIcon } from '../icons/AppIcon';
import { AddCircleIcon } from '../icons/SolarIcons';
import { usePlatform } from '../../context/PlatformContext';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import { ApiError, apiRequest, apiV1 } from '../../api/client';
import type {
  ContentPage,
  ContentPageBlock,
  ContentPagePlacement,
  ContentPageRevisionRecord,
  GuestReview,
  MediaAssetRecord,
  MediaAssetUsageRef,
  SeoDiagnosticsReport,
} from '../../types/domain';
import { ThemedSelect } from '../ui/ThemedSelect';
import { ImageUploadField } from '../common/ImageUploadField';
import { convertFileToWebpDataUrl } from '../../utils/imageWebp';

const BLOCK_TYPE_LABELS: Record<ContentPageBlock['type'], string> = {
  summary: 'Коротко / Резюме',
  paragraph: 'Абзац текста',
  callout: 'Важно / Совет',
  image: 'Фото / Картинка',
  faq: 'Вопросы и ответы (FAQ)',
  cta: 'Кнопка действия',
  steps: 'Нумерованные шаги',
  table: 'Таблица',
};

const MEDIA_FOLDERS = [
  { value: 'general', label: 'Общие' },
  { value: 'menu', label: 'Меню' },
  { value: 'banners', label: 'Баннеры' },
  { value: 'pages', label: 'Страницы' },
];

const ENTITY_TYPE_LABELS: Record<MediaAssetUsageRef['entityType'], string> = {
  product: 'Блюдо',
  category: 'Категория',
  banner: 'Баннер',
  logo: 'Логотип',
  page: 'Страница',
};

function formatTodayRu(): string {
  const now = new Date();
  const d = String(now.getDate()).padStart(2, '0');
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${d}.${m}.${now.getFullYear()}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

export function PagesView() {
  const { pages, brandSettings, refreshAdminWorkspace, notifySuccess } = usePlatform();
  const [sectionTab, setSectionTab] = usePersistedTab<
    'pages' | 'media' | 'reviews' | 'seo'
  >({
    storageKey: 'pages_section_tab',
    queryParam: 'tab',
    defaultValue: 'pages',
    allowedValues: ['pages', 'media', 'reviews', 'seo'],
  });
  const [autoFillingAlts, setAutoFillingAlts] = useState(false);
  const [lightboxAsset, setLightboxAsset] = useState<MediaAssetRecord | null>(null);

  useEffect(() => {
    if (!lightboxAsset) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxAsset(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxAsset]);
  const [selectedId, setSelectedId] = useState<string>(pages[0]?.id ?? '');
  const [draftPage, setDraftPage] = useState<ContentPage | null>(pages[0] ?? null);
  const [isDirty, setIsDirty] = useState(false);
  useUnsavedChanges('pages_cms_editor', isDirty, `Редактор страницы «${draftPage?.title || 'Без названия'}»`);
  const [mode, setMode] = usePersistedTab<'edit' | 'preview' | 'revisions'>({
    storageKey: 'pages_editor_mode',
    queryParam: 'mode',
    defaultValue: 'edit',
    allowedValues: ['edit', 'preview', 'revisions'],
  });

  // CMS page save, revisions & delete state
  const [savingPage, setSavingPage] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [revisionNote, setRevisionNote] = useState('');
  const [revisions, setRevisions] = useState<ContentPageRevisionRecord[]>([]);
  const [loadingRevisions, setLoadingRevisions] = useState(false);
  const [restoringRevision, setRestoringRevision] = useState<number | null>(null);
  const [confirmDeletePageId, setConfirmDeletePageId] = useState<string | null>(null);
  const [deletingPageId, setDeletingPageId] = useState<string | null>(null);

  // Media Library state
  const [mediaAssets, setMediaAssets] = useState<MediaAssetRecord[]>([]);
  const [loadingMedia, setLoadingMedia] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [mediaFolderFilter, setMediaFolderFilter] = useState<string>('all');
  const [mediaUploadFolder, setMediaUploadFolder] = useState<string>('general');
  const [mediaSearch, setMediaSearch] = useState<string>('');
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [editingAltMap, setEditingAltMap] = useState<Record<string, string>>({});
  const [savingMediaId, setSavingMediaId] = useState<string | null>(null);
  const [deletingMediaId, setDeletingMediaId] = useState<string | null>(null);
  const [mediaInUseWarning, setMediaInUseWarning] = useState<{
    assetId: string;
    message: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Guest Reviews moderation & official reply state
  const [reviews, setReviews] = useState<GuestReview[]>([]);
  const [loadingReviews, setLoadingReviews] = useState(false);
  const [reviewsError, setReviewsError] = useState<string | null>(null);
  const [togglingReviewId, setTogglingReviewId] = useState<string | null>(null);
  const [reviewStatusFilter, setReviewStatusFilter] = useState<string>('all');
  const [reviewRatingFilter, setReviewRatingFilter] = useState<string>('all');
  const [reviewSearch, setReviewSearch] = useState<string>('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [savingReplyId, setSavingReplyId] = useState<string | null>(null);
  const [confirmDeleteReviewId, setConfirmDeleteReviewId] = useState<string | null>(null);
  const [deletingReviewId, setDeletingReviewId] = useState<string | null>(null);

  // SEO Diagnostics state
  const [seoReport, setSeoReport] = useState<SeoDiagnosticsReport | null>(null);
  const [loadingSeo, setLoadingSeo] = useState(false);
  const [seoError, setSeoError] = useState<string | null>(null);

  const activePage = draftPage;

  useEffect(() => {
    if (!selectedId && pages.length > 0) {
      setSelectedId(pages[0].id);
      setDraftPage(pages[0]);
      setIsDirty(false);
      return;
    }
    if (!isDirty) {
      const matched = pages.find((p) => p.id === selectedId) ?? pages[0] ?? null;
      if (matched) {
        setDraftPage(matched);
      }
    }
  }, [pages, selectedId, isDirty]);

  const loadRevisions = useCallback(async (pageId: string) => {
    if (!pageId) {
      setRevisions([]);
      return;
    }
    setLoadingRevisions(true);
    try {
      const res = await apiV1.listCmsPageRevisions(pageId);
      setRevisions(res.revisions);
    } catch {
      setRevisions([]);
    } finally {
      setLoadingRevisions(false);
    }
  }, []);

  const loadMedia = useCallback(async () => {
    setLoadingMedia(true);
    setMediaError(null);
    try {
      const res = await apiV1.listMediaAssets({
        folder: mediaFolderFilter,
        search: mediaSearch.trim() || undefined,
      });
      setMediaAssets(res.assets);
      setEditingAltMap((prev) => {
        const next = { ...prev };
        for (const a of res.assets) {
          if (next[a.id] === undefined) next[a.id] = a.altText;
        }
        return next;
      });
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Не удалось загрузить медиатеку');
    } finally {
      setLoadingMedia(false);
    }
  }, [mediaFolderFilter, mediaSearch]);

  const loadReviews = useCallback(async () => {
    setLoadingReviews(true);
    setReviewsError(null);
    try {
      const res = await apiRequest<{ reviews: GuestReview[] }>('/api/admin/reviews', {
        auth: true,
      });
      setReviews(res.reviews);
      setReplyDrafts((prev) => {
        const next = { ...prev };
        for (const r of res.reviews) {
          if (next[r.id] === undefined) next[r.id] = r.replyText ?? '';
        }
        return next;
      });
    } catch (err) {
      setReviewsError(err instanceof Error ? err.message : 'Не удалось загрузить отзывы');
    } finally {
      setLoadingReviews(false);
    }
  }, []);

  const loadSeoDiagnostics = useCallback(async () => {
    setLoadingSeo(true);
    setSeoError(null);
    try {
      const res = await apiV1.getCmsSeoDiagnostics();
      setSeoReport(res.report);
    } catch (err) {
      setSeoError(err instanceof Error ? err.message : 'Не удалось рассчитать SEO-диагностику');
    } finally {
      setLoadingSeo(false);
    }
  }, []);

  useEffect(() => {
    loadReviews();
  }, [loadReviews]);

  useEffect(() => {
    if (sectionTab === 'media') {
      loadMedia();
    } else if (sectionTab === 'seo') {
      loadSeoDiagnostics();
    }
  }, [sectionTab, loadMedia, loadSeoDiagnostics]);

  useEffect(() => {
    if (activePage?.id && sectionTab === 'pages') {
      loadRevisions(activePage.id);
    }
  }, [activePage?.id, sectionTab, loadRevisions]);

  // ---------------- CMS PAGE HANDLERS ----------------

  const selectPageById = (pageId: string) => {
    const target = pages.find((p) => p.id === pageId) ?? null;
    setSelectedId(pageId);
    setDraftPage(target);
    setIsDirty(false);
    setPageError(null);
    setConfirmDeletePageId(null);
  };

  const updatePageLocal = (patch: Partial<ContentPage>) => {
    setPageError(null);
    setIsDirty(true);
    setDraftPage((prev) => (prev ? { ...prev, ...patch, updatedAt: formatTodayRu() } : prev));
  };

  const handleSavePageRevision = async (overrideStatus?: 'published' | 'draft') => {
    if (!activePage) return;
    setSavingPage(true);
    setPageError(null);
    try {
      const nextStatus = overrideStatus ?? activePage.status;
      const res = await apiV1.saveCmsPage({
        id: activePage.id,
        title: activePage.title,
        slug: activePage.slug,
        status: nextStatus,
        placement: activePage.placement,
        sortOrder: activePage.sortOrder,
        seoTitle: activePage.seoTitle,
        seoDescription: activePage.seoDescription,
        blocks: activePage.blocks,
        note: revisionNote.trim() || undefined,
      });
      setSelectedId(res.page.id);
      setDraftPage(res.page);
      setIsDirty(false);
      setRevisionNote('');
      await Promise.all([refreshAdminWorkspace(), loadRevisions(res.page.id)]);
      notifySuccess(
        `Сохранена ревизия v${res.revision.revision}`,
        `${res.page.title} (/${res.page.slug})`,
      );
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'Не удалось сохранить страницу');
    } finally {
      setSavingPage(false);
    }
  };

  const handleRestoreRevision = async (revisionNumber: number) => {
    if (!activePage) return;
    setRestoringRevision(revisionNumber);
    setPageError(null);
    try {
      const res = await apiV1.restoreCmsPageRevision(activePage.id, revisionNumber);
      setDraftPage(res.page);
      setIsDirty(false);
      await Promise.all([refreshAdminWorkspace(), loadRevisions(res.page.id)]);
      notifySuccess(
        `Восстановлена версия v${revisionNumber}`,
        `Создана актуальная ревизия v${res.revision.revision}`,
      );
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'Не удалось восстановить ревизию');
    } finally {
      setRestoringRevision(null);
    }
  };

  const handleDeletePage = async (pageId: string) => {
    setDeletingPageId(pageId);
    setPageError(null);
    try {
      await apiV1.deleteCmsPage(pageId);
      const remaining = pages.filter((p) => p.id !== pageId);
      setConfirmDeletePageId(null);
      if (selectedId === pageId) {
        const fallback = remaining[0] ?? null;
        setSelectedId(fallback?.id ?? '');
        setDraftPage(fallback);
        setIsDirty(false);
      }
      await refreshAdminWorkspace();
      notifySuccess('Страница удалена', pageId);
    } catch (err) {
      setPageError(err instanceof Error ? err.message : 'Не удалось удалить страницу');
    } finally {
      setDeletingPageId(null);
    }
  };

  const createNewPage = () => {
    const fresh: ContentPage = {
      id: `pg-${Date.now()}`,
      title: 'Новая страница',
      slug: `page-${Date.now().toString().slice(-4)}`,
      status: 'draft',
      placement: 'footer',
      sortOrder: pages.length + 1,
      seoTitle: `Новая страница — ${brandSettings.brandName || 'Ресторан'}`,
      seoDescription: '',
      updatedAt: formatTodayRu(),
      blocks: [
        {
          id: `b-${Date.now()}`,
          type: 'summary',
          title: 'Краткое содержание',
          body: 'Добавьте ключевую информацию для гостей.',
        },
      ],
    };
    setSelectedId(fresh.id);
    setDraftPage(fresh);
    setIsDirty(true);
    setRevisions([]);
    setMode('edit');
    setPageError(null);
    notifySuccess('Черновик страницы создан', 'Нажмите «Сохранить ревизию» для записи в БД');
  };

  const addBlock = (type: ContentPageBlock['type']) => {
    if (!activePage) return;
    const block: ContentPageBlock = {
      id: `b-${Date.now()}`,
      type,
      title:
        type === 'faq'
          ? 'Частые вопросы'
          : type === 'cta'
            ? 'Готовы сделать заказ?'
            : type === 'image'
              ? 'Подпись к фото'
              : BLOCK_TYPE_LABELS[type],
      body:
        type === 'steps'
          ? '1. Первый шаг\n2. Второй шаг\n3. Третий шаг'
          : type === 'table'
            ? 'Зона | Стоимость | Время\nЗелёная | 0 ₽ | 30 мин\nЖёлтая | 190 ₽ | 45 мин'
            : type === 'image' || type === 'faq'
              ? ''
              : type === 'cta'
                ? 'Выберите любимые блюда — привезём горячими за 35–45 минут.'
                : 'Текст структурного блока страницы...',
      tone: type === 'callout' ? 'tip' : undefined,
      imageUrl: type === 'image' ? '' : undefined,
      ctaLabel: type === 'cta' ? 'Перейти в меню' : undefined,
      ctaUrl: type === 'cta' ? '/catalog' : undefined,
      faqItems:
        type === 'faq'
          ? [{ q: 'Сколько времени занимает доставка?', a: 'В среднем 35–45 минут с момента подтверждения заказа.' }]
          : undefined,
    };
    updatePageLocal({ blocks: [...activePage.blocks, block] });
  };

  const handleAutoFillEmptyAlts = async () => {
    const emptyAssets = mediaAssets.filter((a) => !a.altText?.trim());
    if (emptyAssets.length === 0) {
      notifySuccess('Все Alt-тексты уже заполнены', 'Пустых описаний не найдено');
      return;
    }
    setAutoFillingAlts(true);
    let updatedCount = 0;
    try {
      for (const asset of emptyAssets) {
        const ref = asset.usedBy?.[0];
        const generatedAlt = ref
          ? `${ref.entityLabel} — ${ENTITY_TYPE_LABELS[ref.entityType].toLowerCase()}`
          : asset.filename
              .replace(/\.[^.]+$/, '')
              .replace(/^img-[a-f0-9-]+$/i, 'Изображение меню ресторана')
              .replace(/[_-]+/g, ' ')
              .trim();
        if (!generatedAlt) continue;
        await apiV1.updateMediaAsset(asset.id, { altText: generatedAlt });
        updatedCount += 1;
      }
      await loadMedia();
      notifySuccess(`Заполнено Alt-текстов: ${updatedCount}`, 'SEO-описания изображений обновлены');
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Не удалось автозаполнить Alt-тексты');
    } finally {
      setAutoFillingAlts(false);
    }
  };

  // ---------------- MEDIA HANDLERS ----------------

  const handleUploadFile = async (file: File) => {
    setUploadingMedia(true);
    setMediaError(null);
    try {
      const dataBase64 = await convertFileToWebpDataUrl(file);
      const res = await apiV1.uploadMediaAsset({
        dataBase64,
        folder: mediaUploadFolder,
        altText: file.name.replace(/\.[^.]+$/, '').slice(0, 120),
      });
      notifySuccess('Изображение загружено в медиатеку', res.filename);
      await loadMedia();
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Не удалось загрузить файл');
    } finally {
      setUploadingMedia(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSaveMediaMeta = async (asset: MediaAssetRecord, patch: { altText?: string; folder?: string }) => {
    setSavingMediaId(asset.id);
    setMediaError(null);
    try {
      const res = await apiV1.updateMediaAsset(asset.id, patch);
      setMediaAssets((prev) => prev.map((a) => (a.id === asset.id ? res.asset : a)));
      setEditingAltMap((prev) => ({ ...prev, [asset.id]: res.asset.altText }));
      notifySuccess('Метаданные обновлены', asset.filename);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Не удалось обновить файл');
    } finally {
      setSavingMediaId(null);
    }
  };

  const handleDeleteMedia = async (assetId: string, force = false) => {
    setDeletingMediaId(assetId);
    setMediaError(null);
    try {
      await apiV1.deleteMediaAsset(assetId, force);
      setMediaAssets((prev) => prev.filter((a) => a.id !== assetId));
      setMediaInUseWarning(null);
      notifySuccess('Медиафайл удалён', force ? 'Принудительное удаление выполнено' : 'Файл удалён с диска');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setMediaInUseWarning({ assetId, message: err.message });
      } else {
        setMediaError(err instanceof Error ? err.message : 'Не удалось удалить файл');
      }
    } finally {
      setDeletingMediaId(null);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notifySuccess('Скопировано в буфер обмена', label);
    } catch {
      notifySuccess('Путь готов к копированию', text);
    }
  };

  // ---------------- REVIEWS HANDLERS ----------------

  const toggleReviewPublished = async (review: GuestReview) => {
    setTogglingReviewId(review.id);
    try {
      const res = await apiRequest<{ review: GuestReview }>(
        `/api/admin/reviews/${encodeURIComponent(review.id)}`,
        {
          method: 'PATCH',
          auth: true,
          body: JSON.stringify({ published: !review.published }),
        },
      );
      setReviews((prev) => prev.map((r) => (r.id === review.id ? res.review : r)));
      notifySuccess(
        res.review.published ? 'Отзыв опубликован на витрине' : 'Отзыв скрыт с витрины',
        `${review.authorName}${review.orderNumber ? ` · ${review.orderNumber}` : ''}`,
      );
    } catch (err) {
      setReviewsError(err instanceof Error ? err.message : 'Не удалось обновить статус отзыва');
    } finally {
      setTogglingReviewId(null);
    }
  };

  const handleSaveReviewReply = async (review: GuestReview) => {
    setSavingReplyId(review.id);
    setReviewsError(null);
    try {
      const replyText = (replyDrafts[review.id] ?? '').trim();
      const res = await apiV1.replyToReview(review.id, { replyText });
      setReviews((prev) => prev.map((r) => (r.id === review.id ? res.review : r)));
      setReplyDrafts((prev) => ({ ...prev, [review.id]: res.review.replyText ?? '' }));
      notifySuccess(
        replyText ? 'Официальный ответ опубликован' : 'Ответ ресторана удалён',
        review.authorName,
      );
    } catch (err) {
      setReviewsError(err instanceof Error ? err.message : 'Не удалось сохранить ответ');
    } finally {
      setSavingReplyId(null);
    }
  };

  const handleDeleteReview = async (reviewId: string) => {
    setDeletingReviewId(reviewId);
    setReviewsError(null);
    try {
      await apiV1.deleteReview(reviewId);
      setReviews((prev) => prev.filter((r) => r.id !== reviewId));
      setConfirmDeleteReviewId(null);
      notifySuccess('Отзыв удалён', reviewId);
    } catch (err) {
      setReviewsError(err instanceof Error ? err.message : 'Не удалось удалить отзыв');
    } finally {
      setDeletingReviewId(null);
    }
  };

  const filteredReviews = useMemo(() => {
    const q = reviewSearch.trim().toLowerCase();
    return reviews.filter((r) => {
      if (reviewStatusFilter === 'published' && !r.published) return false;
      if (reviewStatusFilter === 'hidden' && r.published) return false;
      if (reviewStatusFilter === 'unanswered' && Boolean(r.replyText?.trim())) return false;
      if (reviewRatingFilter === '5' && r.rating !== 5) return false;
      if (reviewRatingFilter === '4' && r.rating !== 4) return false;
      if (reviewRatingFilter === 'low' && r.rating > 3) return false;
      if (
        q &&
        !r.authorName.toLowerCase().includes(q) &&
        !r.comment.toLowerCase().includes(q) &&
        !(r.orderNumber ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [reviews, reviewStatusFilter, reviewRatingFilter, reviewSearch]);

  const publishedReviewsCount = reviews.filter((r) => r.published).length;
  const repliedReviewsCount = reviews.filter((r) => Boolean(r.replyText?.trim())).length;
  const averageRating =
    reviews.length > 0
      ? (reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length).toFixed(1)
      : '5.0';

  return (
    <div className="space-y-5">
      {/* Header & Section Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Страницы, медиатека и SEO
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Редактор страниц с ревизиями, библиотека изображений, ответы на отзывы и диагностика индексации
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            className="inline-flex flex-wrap rounded-xl p-1"
            style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
          >
            {(
              [
                { id: 'pages', label: `Страницы (${pages.length})`, icon: 'document' },
                { id: 'media', label: `Медиатека (${mediaAssets.length})`, icon: 'image' },
                { id: 'reviews', label: `Отзывы (${reviews.length})`, icon: 'chat' },
                { id: 'seo', label: 'SEO и Sitemap', icon: 'globe' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setSectionTab(tab.id);
                  if (tab.id === 'reviews') loadReviews();
                  if (tab.id === 'media') loadMedia();
                  if (tab.id === 'seo') loadSeoDiagnostics();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: sectionTab === tab.id ? 'var(--restavo-surface)' : 'transparent',
                  color: sectionTab === tab.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                }}
              >
                <AppIcon name={tab.icon} size={13} />
                <span>{tab.label}</span>
              </button>
            ))}
          </div>

          {sectionTab === 'pages' && (
            <button
              type="button"
              onClick={createNewPage}
              className="inline-flex h-9 items-center gap-2 rounded-xl px-4 text-xs font-semibold whitespace-nowrap"
              style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
            >
              <AddCircleIcon size={16} />
              <span>Создать страницу</span>
            </button>
          )}

          {sectionTab === 'media' && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadingMedia}
              className="inline-flex h-9 items-center gap-2 rounded-xl px-4 text-xs font-semibold whitespace-nowrap disabled:opacity-60"
              style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
            >
              <AppIcon name="upload" size={14} />
              <span>{uploadingMedia ? 'Загрузка…' : 'Загрузить фото'}</span>
            </button>
          )}

          {sectionTab === 'reviews' && (
            <button
              type="button"
              onClick={loadReviews}
              disabled={loadingReviews}
              className="inline-flex h-9 items-center gap-2 rounded-xl px-4 text-xs font-semibold whitespace-nowrap"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <AppIcon name="refresh" size={14} className={loadingReviews ? 'animate-spin' : ''} />
              <span>Обновить</span>
            </button>
          )}

          {sectionTab === 'seo' && (
            <button
              type="button"
              onClick={loadSeoDiagnostics}
              disabled={loadingSeo}
              className="inline-flex h-9 items-center gap-2 rounded-xl px-4 text-xs font-semibold whitespace-nowrap"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <AppIcon name="refresh" size={14} className={loadingSeo ? 'animate-spin' : ''} />
              <span>Пересчитать SEO</span>
            </button>
          )}
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleUploadFile(f);
        }}
      />

      {/* ==================== TAB 1: CMS PAGES & REVISIONS ==================== */}
      {sectionTab === 'pages' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left Pages List */}
          <aside className="restavo-surface lg:col-span-4 p-3 space-y-1.5 h-fit">
            {pages.length === 0 ? (
              <div className="p-4 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Нет страниц. Нажмите «Создать страницу».
              </div>
            ) : (
              pages.map((pg) => {
                const active = activePage?.id === pg.id;
                const confirmingDelete = confirmDeletePageId === pg.id;
                return (
                  <div
                    key={pg.id}
                    className="rounded-xl transition-colors"
                    style={{ backgroundColor: active ? 'var(--restavo-accent-soft)' : 'transparent' }}
                  >
                    <div className="flex items-start justify-between gap-2 px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => selectPageById(pg.id)}
                        className="flex flex-1 flex-col text-left min-w-0"
                      >
                        <span
                          className="truncate text-sm font-semibold"
                          style={{ color: active ? 'var(--restavo-accent)' : 'var(--restavo-heading)' }}
                        >
                          {pg.title}
                        </span>
                        <span className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          /{pg.slug} · {pg.status === 'published' ? 'Опубликована' : 'Черновик'} ·{' '}
                          {pg.placement === 'header' ? 'Шапка' : pg.placement === 'footer' ? 'Футер' : 'Скрыта'}
                        </span>
                        <span className="font-mono-tabular mt-0.5 text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                          Обновлена: {pg.updatedAt}
                        </span>
                      </button>

                      {!confirmingDelete ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeletePageId(pg.id)}
                          aria-label={`Удалить страницу ${pg.title}`}
                          className="rounded-lg p-1.5 opacity-60 transition-opacity hover:opacity-100"
                          style={{ color: 'var(--restavo-muted)' }}
                        >
                          <AppIcon name="delete" size={14} />
                        </button>
                      ) : (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={deletingPageId === pg.id}
                            onClick={() => handleDeletePage(pg.id)}
                            className="rounded-lg px-2 py-1 text-[11px] font-semibold"
                            style={{ backgroundColor: 'rgba(220,38,38,0.14)', color: '#DC2626' }}
                          >
                            {deletingPageId === pg.id ? '…' : 'Удалить'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeletePageId(null)}
                            className="rounded-lg px-2 py-1 text-[11px] font-medium"
                            style={{ color: 'var(--restavo-muted)' }}
                          >
                            Отмена
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </aside>

          {/* Right WYSIWYG Block Editor + Revisions */}
          {activePage && (
            <section className="restavo-surface lg:col-span-8 p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div
                  className="inline-flex rounded-xl p-1"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                >
                  <button
                    type="button"
                    onClick={() => setMode('edit')}
                    className="rounded-lg px-3 py-1.5 text-xs font-semibold"
                    style={{
                      backgroundColor: mode === 'edit' ? 'var(--restavo-surface)' : 'transparent',
                      color: mode === 'edit' ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                    }}
                  >
                    Редактор блоков
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('preview')}
                    className="rounded-lg px-3 py-1.5 text-xs font-semibold"
                    style={{
                      backgroundColor: mode === 'preview' ? 'var(--restavo-surface)' : 'transparent',
                      color: mode === 'preview' ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                    }}
                  >
                    Предпросмотр
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('revisions');
                      loadRevisions(activePage.id);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                    style={{
                      backgroundColor: mode === 'revisions' ? 'var(--restavo-surface)' : 'transparent',
                      color: mode === 'revisions' ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                    }}
                  >
                    <AppIcon name="history" size={13} />
                    <span>Ревизии ({revisions.length})</span>
                  </button>
                  {activePage.status === 'published' && activePage.slug && (
                    <a
                      href={`/page/${encodeURIComponent(activePage.slug)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-opacity hover:opacity-80"
                      style={{ color: 'var(--restavo-accent)' }}
                    >
                      <span>На сайте</span>
                      <AppIcon name="externalLink" size={12} />
                    </a>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isDirty && (
                    <span
                      className="rounded-lg px-2 py-1 text-[11px] font-semibold"
                      style={{ backgroundColor: 'rgba(217,119,6,0.14)', color: '#B45309' }}
                    >
                      Не сохранено
                    </span>
                  )}
                  <div className="w-[170px]">
                    <ThemedSelect
                      size="sm"
                      aria-label="Место показа страницы"
                      value={activePage.placement}
                      onChange={(val) => val && updatePageLocal({ placement: val as ContentPagePlacement })}
                      data={[
                        { value: 'header', label: 'В шапке' },
                        { value: 'footer', label: 'В футере' },
                        { value: 'hidden', label: 'Скрытая по ссылке' },
                      ]}
                      allowDeselect={false}
                    />
                  </div>
                  <div className="w-[148px]">
                    <ThemedSelect
                      size="sm"
                      aria-label="Статус публикации"
                      value={activePage.status}
                      onChange={(val) =>
                        val && updatePageLocal({ status: val as 'published' | 'draft' })
                      }
                      data={[
                        { value: 'published', label: 'Опубликована' },
                        { value: 'draft', label: 'Черновик' },
                      ]}
                      allowDeselect={false}
                    />
                  </div>
                  <button
                    type="button"
                    disabled={savingPage}
                    onClick={() => handleSavePageRevision()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-60"
                    style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
                  >
                    <AppIcon name="save" size={14} />
                    <span>{savingPage ? 'Сохранение…' : 'Сохранить ревизию'}</span>
                  </button>
                </div>
              </div>

              {pageError && (
                <div
                  role="alert"
                  className="rounded-xl px-4 py-3 text-xs font-medium"
                  style={{ backgroundColor: 'rgba(220,38,38,0.1)', color: '#DC2626' }}
                >
                  {pageError}
                </div>
              )}

              {mode === 'edit' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="pg-title" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                        Заголовок страницы
                      </label>
                      <input
                        id="pg-title"
                        type="text"
                        value={activePage.title}
                        onChange={(e) => updatePageLocal({ title: e.target.value })}
                        className="h-9 w-full rounded-xl px-3 text-sm outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-section)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                    </div>
                    <div>
                      <label htmlFor="pg-slug" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                        ЧПУ URL (slug — только a-z, 0-9, дефис)
                      </label>
                      <input
                        id="pg-slug"
                        type="text"
                        value={activePage.slug}
                        onChange={(e) => updatePageLocal({ slug: e.target.value })}
                        className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-section)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                    </div>
                  </div>

                  {/* Revision comment */}
                  <div>
                    <label htmlFor="pg-rev-note" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      Комментарий к ревизии (необязательно)
                    </label>
                    <input
                      id="pg-rev-note"
                      type="text"
                      value={revisionNote}
                      onChange={(e) => setRevisionNote(e.target.value)}
                      placeholder="Например: Обновили условия бесплатной доставки"
                      className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>

                  {/* Insert Block Toolbar */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                      Вставить блок:
                    </span>
                    {(Object.keys(BLOCK_TYPE_LABELS) as ContentPageBlock['type'][]).map((type) => (
                      <button
                        key={type}
                        type="button"
                        onClick={() => addBlock(type)}
                        className="rounded-lg px-2.5 py-1 text-xs font-medium"
                        style={{
                          backgroundColor: 'var(--restavo-section)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      >
                        + {BLOCK_TYPE_LABELS[type]}
                      </button>
                    ))}
                  </div>

                  {/* Blocks */}
                  <div className="space-y-3">
                    {activePage.blocks.map((block) => (
                      <div key={block.id} className="restavo-section-bg space-y-2 p-3.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold" style={{ color: 'var(--restavo-accent)' }}>
                            {BLOCK_TYPE_LABELS[block.type]}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updatePageLocal({
                                blocks: activePage.blocks.filter((b) => b.id !== block.id),
                              })
                            }
                            className="text-xs font-medium"
                            style={{ color: '#DC2626' }}
                          >
                            Удалить блок
                          </button>
                        </div>
                        <input
                          type="text"
                          value={block.title ?? ''}
                          onChange={(e) =>
                            updatePageLocal({
                              blocks: activePage.blocks.map((b) =>
                                b.id === block.id ? { ...b, title: e.target.value } : b,
                              ),
                            })
                          }
                          placeholder={
                            block.type === 'image'
                              ? 'Подпись к изображению'
                              : block.type === 'cta'
                                ? 'Заголовок призыва к действию'
                                : 'Подзаголовок блока'
                          }
                          aria-label="Подзаголовок блока"
                          className="h-8 w-full rounded-lg px-2.5 text-xs font-semibold outline-none"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        />

                        {block.type === 'image' && (
                          <ImageUploadField
                            label="Изображение блока"
                            value={block.imageUrl ?? ''}
                            onChange={(url) =>
                              updatePageLocal({
                                blocks: activePage.blocks.map((b) =>
                                  b.id === block.id ? { ...b, imageUrl: url } : b,
                                ),
                              })
                            }
                          />
                        )}

                        {block.type === 'cta' && (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <input
                              type="text"
                              value={block.ctaLabel ?? ''}
                              onChange={(e) =>
                                updatePageLocal({
                                  blocks: activePage.blocks.map((b) =>
                                    b.id === block.id ? { ...b, ctaLabel: e.target.value } : b,
                                  ),
                                })
                              }
                              placeholder="Текст кнопки (например: Перейти в меню)"
                              className="h-8 w-full rounded-lg px-2.5 text-xs outline-none"
                              style={{
                                backgroundColor: 'var(--restavo-surface)',
                                border: '1px solid var(--restavo-border)',
                                color: 'var(--restavo-heading)',
                              }}
                            />
                            <input
                              type="text"
                              value={block.ctaUrl ?? ''}
                              onChange={(e) =>
                                updatePageLocal({
                                  blocks: activePage.blocks.map((b) =>
                                    b.id === block.id ? { ...b, ctaUrl: e.target.value } : b,
                                  ),
                                })
                              }
                              placeholder="Ссылка (/catalog, /aktsii или https://...)"
                              className="h-8 w-full rounded-lg px-2.5 text-xs outline-none"
                              style={{
                                backgroundColor: 'var(--restavo-surface)',
                                border: '1px solid var(--restavo-border)',
                                color: 'var(--restavo-heading)',
                              }}
                            />
                          </div>
                        )}

                        {block.type === 'faq' ? (
                          <div className="space-y-2">
                            {(block.faqItems ?? []).map((item, faqIdx) => (
                              <div
                                key={faqIdx}
                                className="rounded-lg p-2.5 space-y-1.5"
                                style={{
                                  backgroundColor: 'var(--restavo-surface)',
                                  border: '1px solid var(--restavo-border)',
                                }}
                              >
                                <div className="flex items-center gap-2">
                                  <input
                                    type="text"
                                    value={item.q}
                                    onChange={(e) => {
                                      const nextFaq = [...(block.faqItems ?? [])];
                                      nextFaq[faqIdx] = { ...nextFaq[faqIdx], q: e.target.value };
                                      updatePageLocal({
                                        blocks: activePage.blocks.map((b) =>
                                          b.id === block.id ? { ...b, faqItems: nextFaq } : b,
                                        ),
                                      });
                                    }}
                                    placeholder="Вопрос гостя…"
                                    className="h-8 flex-1 rounded-lg px-2.5 text-xs font-semibold outline-none"
                                    style={{
                                      backgroundColor: 'var(--restavo-section)',
                                      border: '1px solid var(--restavo-border)',
                                      color: 'var(--restavo-heading)',
                                    }}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const nextFaq = (block.faqItems ?? []).filter((_, i) => i !== faqIdx);
                                      updatePageLocal({
                                        blocks: activePage.blocks.map((b) =>
                                          b.id === block.id ? { ...b, faqItems: nextFaq } : b,
                                        ),
                                      });
                                    }}
                                    className="text-[11px] font-medium text-red-500"
                                  >
                                    Удалить
                                  </button>
                                </div>
                                <textarea
                                  rows={2}
                                  value={item.a}
                                  onChange={(e) => {
                                    const nextFaq = [...(block.faqItems ?? [])];
                                    nextFaq[faqIdx] = { ...nextFaq[faqIdx], a: e.target.value };
                                    updatePageLocal({
                                      blocks: activePage.blocks.map((b) =>
                                        b.id === block.id ? { ...b, faqItems: nextFaq } : b,
                                      ),
                                    });
                                  }}
                                  placeholder="Ответ…"
                                  className="w-full rounded-lg p-2 text-xs outline-none"
                                  style={{
                                    backgroundColor: 'var(--restavo-section)',
                                    border: '1px solid var(--restavo-border)',
                                    color: 'var(--restavo-text)',
                                  }}
                                />
                              </div>
                            ))}
                            <button
                              type="button"
                              onClick={() => {
                                const nextFaq = [...(block.faqItems ?? []), { q: '', a: '' }];
                                updatePageLocal({
                                  blocks: activePage.blocks.map((b) =>
                                    b.id === block.id ? { ...b, faqItems: nextFaq } : b,
                                  ),
                                });
                              }}
                              className="rounded-lg px-2.5 py-1 text-xs font-semibold"
                              style={{
                                backgroundColor: 'var(--restavo-surface)',
                                border: '1px solid var(--restavo-border)',
                                color: 'var(--restavo-accent)',
                              }}
                            >
                              + Добавить вопрос
                            </button>
                          </div>
                        ) : (
                          <textarea
                            rows={block.type === 'image' || block.type === 'cta' ? 2 : 3}
                            value={block.body}
                            onChange={(e) =>
                              updatePageLocal({
                                blocks: activePage.blocks.map((b) =>
                                  b.id === block.id ? { ...b, body: e.target.value } : b,
                                ),
                              })
                            }
                            placeholder={block.type === 'image' ? 'Дополнительное описание (необязательно)' : 'Содержимое блока'}
                            aria-label="Содержимое блока"
                            className="w-full rounded-lg p-2.5 text-xs outline-none"
                            style={{
                              backgroundColor: 'var(--restavo-surface)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-text)',
                            }}
                          />
                        )}
                      </div>
                    ))}
                  </div>

                  {/* SEO Panel */}
                  <div className="space-y-2.5 pt-3" style={{ borderTop: '1px solid var(--restavo-border)' }}>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                        SEO-настройки страницы
                      </span>
                      <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        Title: {activePage.seoTitle.length}/65 · Desc: {activePage.seoDescription.length}/165
                      </span>
                    </div>
                    <input
                      type="text"
                      value={activePage.seoTitle}
                      onChange={(e) => updatePageLocal({ seoTitle: e.target.value })}
                      placeholder="SEO Title"
                      aria-label="SEO Title"
                      className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                    <textarea
                      rows={2}
                      value={activePage.seoDescription}
                      onChange={(e) => updatePageLocal({ seoDescription: e.target.value })}
                      placeholder="SEO Description"
                      aria-label="SEO Description"
                      className="w-full rounded-xl p-3 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>
                </div>
              )}

              {mode === 'preview' && (
                <article className="space-y-4">
                  <h3 className="text-2xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    {activePage.title}
                  </h3>
                  {activePage.blocks.map((block) => (
                    <div
                      key={block.id}
                      className={
                        block.type === 'summary' || block.type === 'callout'
                          ? 'restavo-section-bg space-y-1 p-4'
                          : 'space-y-1'
                      }
                    >
                      {block.title && (
                        <div className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {block.title}
                        </div>
                      )}
                      <div
                        className="whitespace-pre-wrap text-sm leading-relaxed"
                        style={{ color: 'var(--restavo-text)' }}
                      >
                        {block.body}
                      </div>
                    </div>
                  ))}
                </article>
              )}

              {mode === 'revisions' && (
                <div className="space-y-3">
                  {loadingRevisions ? (
                    <div className="p-6 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      Загружаем историю ревизий…
                    </div>
                  ) : revisions.length === 0 ? (
                    <div
                      className="rounded-xl p-6 text-center text-xs"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        color: 'var(--restavo-muted)',
                      }}
                    >
                      Для этой страницы ещё нет сохранённых серверных ревизий. Нажмите «Сохранить ревизию», чтобы создать первую точку отката.
                    </div>
                  ) : (
                    revisions.map((rev, idx) => (
                      <div
                        key={rev.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl p-3.5"
                        style={{
                          backgroundColor: 'var(--restavo-section)',
                          border: '1px solid var(--restavo-border)',
                        }}
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="font-mono-tabular rounded-md px-2 py-0.5 text-[11px] font-bold"
                              style={{
                                backgroundColor: idx === 0 ? 'var(--restavo-accent-soft)' : 'var(--restavo-surface)',
                                color: idx === 0 ? 'var(--restavo-accent)' : 'var(--restavo-heading)',
                              }}
                            >
                              v{rev.revision}
                            </span>
                            <span className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                              {rev.title}
                            </span>
                            <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                              /{rev.slug}
                            </span>
                            {idx === 0 && (
                              <span
                                className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                                style={{ backgroundColor: 'rgba(16,185,129,0.14)', color: '#059669' }}
                              >
                                Актуальная
                              </span>
                            )}
                          </div>
                          <div className="text-xs" style={{ color: 'var(--restavo-text)' }}>
                            {rev.note || 'Сохранение страницы'}
                          </div>
                          <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            {rev.actorName} · {rev.createdAt} · блоков: {rev.snapshot.blocks?.length ?? 0}
                          </div>
                        </div>

                        {idx > 0 && (
                          <button
                            type="button"
                            disabled={restoringRevision === rev.revision}
                            onClick={() => handleRestoreRevision(rev.revision)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold disabled:opacity-60"
                            style={{
                              backgroundColor: 'var(--restavo-surface)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-heading)',
                            }}
                          >
                            <AppIcon name="restart" size={13} />
                            <span>
                              {restoringRevision === rev.revision ? 'Откат…' : 'Восстановить'}
                            </span>
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* ==================== TAB 2: MEDIA ASSET LIBRARY ==================== */}
      {sectionTab === 'media' && (
        <div className="space-y-4">
          <div className="restavo-surface flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <div
                className="inline-flex flex-wrap rounded-xl p-0.5"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
              >
                {[{ value: 'all', label: 'Все' }, ...MEDIA_FOLDERS].map((f) => {
                  const active = mediaFolderFilter === f.value;
                  return (
                    <button
                      key={f.value}
                      type="button"
                      onClick={() => setMediaFolderFilter(f.value)}
                      className="rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--restavo-surface)' : 'transparent',
                        color: active ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                      }}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
              <input
                type="text"
                value={mediaSearch}
                onChange={(e) => setMediaSearch(e.target.value)}
                placeholder="Поиск по имени или Alt-тексту…"
                aria-label="Поиск в медиатеке"
                className="h-9 w-[220px] rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={autoFillingAlts}
                onClick={() => void handleAutoFillEmptyAlts()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-opacity hover:opacity-85 disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                <AppIcon name="star" size={13} />
                <span>{autoFillingAlts ? 'Заполняем Alt…' : 'Автозаполнить пустые Alt'}</span>
              </button>
              <div className="w-[130px]">
                <ThemedSelect
                  size="sm"
                  aria-label="Папка для новых файлов"
                  value={mediaUploadFolder}
                  onChange={(val) => val && setMediaUploadFolder(val)}
                  data={MEDIA_FOLDERS}
                  allowDeselect={false}
                />
              </div>
            </div>
          </div>

          {mediaError && (
            <div
              role="alert"
              className="rounded-xl px-4 py-3 text-xs font-medium"
              style={{ backgroundColor: 'rgba(220,38,38,0.1)', color: '#DC2626' }}
            >
              {mediaError}
            </div>
          )}

          {loadingMedia && mediaAssets.length === 0 ? (
            <div className="restavo-surface p-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Загружаем библиотеку изображений…
            </div>
          ) : mediaAssets.length === 0 ? (
            <div className="restavo-surface p-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Медиафайлов пока нет. Загрузите PNG, JPEG или WebP (до 3 МБ).
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {mediaAssets.map((asset) => {
                const inUseWarn = mediaInUseWarning?.assetId === asset.id ? mediaInUseWarning : null;
                return (
                  <article key={asset.id} className="restavo-surface flex flex-col overflow-hidden">
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => setLightboxAsset(asset)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setLightboxAsset(asset);
                        }
                      }}
                      title="Нажмите, чтобы посмотреть изображение целиком"
                      className="group relative flex h-44 cursor-zoom-in items-center justify-center overflow-hidden"
                      style={{ backgroundColor: 'var(--restavo-section)' }}
                    >
                      <img
                        src={asset.url}
                        alt={asset.altText || asset.filename}
                        className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                        loading="lazy"
                      />
                      <span
                        className="pointer-events-none absolute bottom-2 left-2 rounded-lg px-2 py-0.5 text-[10px] font-semibold opacity-0 transition-opacity group-hover:opacity-100"
                        style={{
                          backgroundColor: 'rgba(15, 23, 42, 0.72)',
                          color: '#FFFFFF',
                        }}
                      >
                        Открыть целиком
                      </span>
                      <span
                        className="font-mono-tabular absolute right-2 top-2 rounded-lg px-2 py-0.5 text-[10px] font-semibold"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          color: asset.usageCount > 0 ? 'var(--restavo-accent)' : 'var(--restavo-muted)',
                          border: '1px solid var(--restavo-border)',
                        }}
                      >
                        {asset.usageCount > 0 ? `Используется: ${asset.usageCount}` : 'Не используется'}
                      </span>
                    </div>

                    <div className="flex flex-1 flex-col gap-2.5 p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div
                            className="font-mono-tabular truncate text-xs font-semibold"
                            style={{ color: 'var(--restavo-heading)' }}
                            title={asset.filename}
                          >
                            {asset.filename}
                          </div>
                          <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            {formatBytes(asset.sizeBytes)} · {asset.folder} · {asset.createdAt}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyText(asset.url, asset.url)}
                          aria-label="Скопировать URL изображения"
                          className="shrink-0 rounded-lg p-1.5"
                          style={{
                            backgroundColor: 'var(--restavo-section)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        >
                          <AppIcon name="copy" size={13} />
                        </button>
                      </div>

                      {asset.usedBy.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {asset.usedBy.slice(0, 4).map((ref) => (
                            <span
                              key={`${ref.entityType}-${ref.entityId}`}
                              className="rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                              style={{
                                backgroundColor: 'var(--restavo-section)',
                                color: 'var(--restavo-muted)',
                              }}
                            >
                              {ENTITY_TYPE_LABELS[ref.entityType]}: {ref.entityLabel}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={editingAltMap[asset.id] ?? asset.altText}
                          onChange={(e) =>
                            setEditingAltMap((prev) => ({ ...prev, [asset.id]: e.target.value }))
                          }
                          placeholder="Alt-текст для SEO"
                          aria-label="Alt-текст изображения"
                          className="h-8 flex-1 rounded-lg px-2.5 text-xs outline-none"
                          style={{
                            backgroundColor: 'var(--restavo-section)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        />
                        <button
                          type="button"
                          disabled={savingMediaId === asset.id}
                          onClick={() =>
                            handleSaveMediaMeta(asset, {
                              altText: editingAltMap[asset.id] ?? asset.altText,
                            })
                          }
                          className="h-8 rounded-lg px-2.5 text-[11px] font-semibold disabled:opacity-60"
                          style={{
                            backgroundColor: 'var(--restavo-section)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        >
                          {savingMediaId === asset.id ? '…' : 'OK'}
                        </button>
                      </div>

                      {inUseWarn && (
                        <div
                          className="space-y-2 rounded-lg p-2.5 text-[11px]"
                          style={{ backgroundColor: 'rgba(217,119,6,0.12)', color: '#B45309' }}
                        >
                          <div>{inUseWarn.message}</div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={deletingMediaId === asset.id}
                              onClick={() => handleDeleteMedia(asset.id, true)}
                              className="rounded-md px-2 py-1 text-[11px] font-semibold"
                              style={{ backgroundColor: 'rgba(220,38,38,0.16)', color: '#DC2626' }}
                            >
                              Удалить принудительно
                            </button>
                            <button
                              type="button"
                              onClick={() => setMediaInUseWarning(null)}
                              className="rounded-md px-2 py-1 text-[11px] font-medium"
                              style={{ color: 'var(--restavo-heading)' }}
                            >
                              Отмена
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="mt-auto flex items-center justify-between pt-1">
                        <div className="w-[140px]">
                          <ThemedSelect
                            size="xs"
                            aria-label="Папка медиафайла"
                            value={asset.folder}
                            onChange={(val) => val && handleSaveMediaMeta(asset, { folder: val })}
                            data={MEDIA_FOLDERS}
                            allowDeselect={false}
                          />
                        </div>
                        <button
                          type="button"
                          disabled={deletingMediaId === asset.id}
                          onClick={() => handleDeleteMedia(asset.id, false)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium disabled:opacity-60"
                          style={{ color: '#DC2626' }}
                        >
                          <AppIcon name="delete" size={13} />
                          <span>{deletingMediaId === asset.id ? '…' : 'Удалить'}</span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: GUEST REVIEWS & OFFICIAL REPLIES ==================== */}
      {sectionTab === 'reviews' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="restavo-surface p-4">
              <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Всего отзывов
              </div>
              <div className="font-mono-tabular mt-1 text-2xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
                {reviews.length}
              </div>
            </div>
            <div className="restavo-surface p-4">
              <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                На витрине
              </div>
              <div className="font-mono-tabular mt-1 text-2xl font-bold text-emerald-600">
                {publishedReviewsCount}
              </div>
            </div>
            <div className="restavo-surface p-4">
              <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                С ответом ресторана
              </div>
              <div className="font-mono-tabular mt-1 text-2xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
                {repliedReviewsCount}
              </div>
            </div>
            <div className="restavo-surface p-4">
              <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Средняя оценка
              </div>
              <div
                className="font-mono-tabular mt-1 flex items-center gap-1.5 text-2xl font-bold"
                style={{ color: 'var(--restavo-heading)' }}
              >
                <AppIcon name="star" size={18} className="fill-amber-400 text-amber-400" />
                <span>{averageRating}</span>
              </div>
            </div>
          </div>

          <div className="restavo-surface flex flex-wrap items-center gap-2.5 p-3.5">
            <div className="w-[175px]">
              <ThemedSelect
                size="sm"
                aria-label="Фильтр статуса отзывов"
                value={reviewStatusFilter}
                onChange={(val) => setReviewStatusFilter(val || 'all')}
                data={[
                  { value: 'all', label: 'Все статусы' },
                  { value: 'published', label: 'На витрине' },
                  { value: 'hidden', label: 'Скрытые' },
                  { value: 'unanswered', label: 'Без ответа' },
                ]}
                allowDeselect={false}
              />
            </div>
            <div className="w-[155px]">
              <ThemedSelect
                size="sm"
                aria-label="Фильтр оценки"
                value={reviewRatingFilter}
                onChange={(val) => setReviewRatingFilter(val || 'all')}
                data={[
                  { value: 'all', label: 'Все оценки' },
                  { value: '5', label: '5 звёзд' },
                  { value: '4', label: '4 звезды' },
                  { value: 'low', label: '3 звезды и ниже' },
                ]}
                allowDeselect={false}
              />
            </div>
            <input
              type="text"
              value={reviewSearch}
              onChange={(e) => setReviewSearch(e.target.value)}
              placeholder="Поиск по гостю, заказу или тексту…"
              aria-label="Поиск отзывов"
              className="h-9 min-w-[220px] flex-1 rounded-xl px-3 text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>

          {reviewsError && (
            <div
              role="alert"
              className="rounded-xl px-4 py-3 text-xs font-medium"
              style={{ backgroundColor: 'rgba(220,38,38,0.1)', color: '#DC2626' }}
            >
              {reviewsError}
            </div>
          )}

          {loadingReviews && reviews.length === 0 ? (
            <div className="restavo-surface p-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Загружаем отзывы гостей…
            </div>
          ) : filteredReviews.length === 0 ? (
            <div className="restavo-surface p-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Отзывы по заданным фильтрам не найдены.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredReviews.map((review) => {
                const draft = replyDrafts[review.id] ?? review.replyText ?? '';
                const confirmingDelete = confirmDeleteReviewId === review.id;
                return (
                  <article key={review.id} className="restavo-surface space-y-3 p-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="inline-flex items-center gap-0.5"
                            aria-label={`Оценка ${review.rating} из 5`}
                          >
                            {[1, 2, 3, 4, 5].map((star) => (
                              <AppIcon
                                name="star"
                                key={star}
                                size={13}
                                className={
                                  star <= review.rating
                                    ? 'fill-amber-400 text-amber-400'
                                    : 'opacity-30'
                                }
                              />
                            ))}
                          </span>
                          <span className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                            {review.authorName}
                          </span>
                          {review.orderNumber && (
                            <span
                              className="font-mono-tabular rounded-md px-2 py-0.5 text-[11px] font-medium"
                              style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
                            >
                              {review.orderNumber}
                            </span>
                          )}
                          {review.branchName && (
                            <span className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                              · {review.branchName}
                            </span>
                          )}
                          <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            · {review.createdAt}
                          </span>
                        </div>
                        <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-text)' }}>
                          {review.comment}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-3">
                        <Switch
                          size="sm"
                          color="var(--restavo-accent)"
                          checked={review.published}
                          disabled={togglingReviewId === review.id}
                          onChange={() => toggleReviewPublished(review)}
                          label={review.published ? 'На витрине' : 'Скрыт'}
                        />
                        {!confirmingDelete ? (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteReviewId(review.id)}
                            aria-label="Удалить отзыв"
                            className="rounded-lg p-1.5"
                            style={{ color: '#DC2626' }}
                          >
                            <AppIcon name="delete" size={14} />
                          </button>
                        ) : (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingReviewId === review.id}
                              onClick={() => handleDeleteReview(review.id)}
                              className="rounded-lg px-2 py-1 text-[11px] font-semibold"
                              style={{ backgroundColor: 'rgba(220,38,38,0.14)', color: '#DC2626' }}
                            >
                              {deletingReviewId === review.id ? '…' : 'Удалить'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteReviewId(null)}
                              className="rounded-lg px-2 py-1 text-[11px] font-medium"
                              style={{ color: 'var(--restavo-muted)' }}
                            >
                              Отмена
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Official Restaurant Reply */}
                    <div
                      className="rounded-xl p-3 space-y-2"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          Официальный ответ ресторана
                        </span>
                        {review.repliedAt && review.repliedBy && (
                          <span className="font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
                            {review.repliedBy} · {review.repliedAt}
                          </span>
                        )}
                      </div>
                      <textarea
                        rows={2}
                        value={draft}
                        onChange={(e) =>
                          setReplyDrafts((prev) => ({ ...prev, [review.id]: e.target.value }))
                        }
                        placeholder="Напишите официальный ответ от имени ресторана — он отобразится гостям на витрине…"
                        aria-label={`Ответ ресторана на отзыв ${review.authorName}`}
                        className="w-full rounded-lg p-2.5 text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-text)',
                        }}
                      />
                      <div className="flex items-center justify-end gap-2">
                        {Boolean(review.replyText) && (
                          <button
                            type="button"
                            disabled={savingReplyId === review.id}
                            onClick={() => {
                              setReplyDrafts((prev) => ({ ...prev, [review.id]: '' }));
                              void handleSaveReviewReply(review);
                            }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-opacity hover:opacity-80 disabled:opacity-50"
                            style={{
                              backgroundColor: 'var(--restavo-surface)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-muted)',
                            }}
                          >
                            Очистить ответ
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={savingReplyId === review.id || !draft.trim()}
                          onClick={() => handleSaveReviewReply(review)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold disabled:opacity-45"
                          style={{
                            backgroundColor: 'var(--restavo-accent)',
                            color: 'var(--restavo-accent-contrast)',
                          }}
                        >
                          <AppIcon name="send" size={12} />
                          <span>
                            {savingReplyId === review.id ? 'Сохранение…' : 'Сохранить ответ'}
                          </span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 4: SEO & SITEMAP DIAGNOSTICS ==================== */}
      {sectionTab === 'seo' && (
        <div className="space-y-4">
          {seoError && (
            <div
              role="alert"
              className="rounded-xl px-4 py-3 text-xs font-medium"
              style={{ backgroundColor: 'rgba(220,38,38,0.1)', color: '#DC2626' }}
            >
              {seoError}
            </div>
          )}

          {loadingSeo && !seoReport ? (
            <div className="restavo-surface p-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Анализируем SEO-параметры страниц, меню и медиатеки…
            </div>
          ) : seoReport ? (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="restavo-surface p-4">
                  <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                    Индекс здоровья SEO
                  </div>
                  <div
                    className="font-mono-tabular mt-1 text-2xl font-bold"
                    style={{
                      color:
                        seoReport.healthScore >= 85
                          ? '#059669'
                          : seoReport.healthScore >= 60
                            ? '#D97706'
                            : '#DC2626',
                    }}
                  >
                    {seoReport.healthScore} / 100
                  </div>
                </div>
                <div className="restavo-surface p-4">
                  <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                    URL в Sitemap.xml
                  </div>
                  <div className="font-mono-tabular mt-1 text-2xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    {seoReport.sitemapUrlCount}
                  </div>
                </div>
                <div className="restavo-surface p-4">
                  <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                    Критических ошибок
                  </div>
                  <div
                    className="font-mono-tabular mt-1 text-2xl font-bold"
                    style={{ color: seoReport.issuesCount.error > 0 ? '#DC2626' : '#059669' }}
                  >
                    {seoReport.issuesCount.error}
                  </div>
                </div>
                <div className="restavo-surface p-4">
                  <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                    Предупреждений / советов
                  </div>
                  <div className="font-mono-tabular mt-1 text-2xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    {seoReport.issuesCount.warning} / {seoReport.issuesCount.info}
                  </div>
                </div>
              </div>

              {/* Technical SEO endpoints card */}
              <div className="restavo-surface grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
                <div
                  className="flex items-center justify-between gap-3 rounded-xl p-3"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      XML-карта сайта (Sitemap 0.9)
                    </div>
                    <div className="font-mono-tabular truncate text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      /sitemap.xml · {seoReport.publishedPagesCount} опубл. страниц
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => copyText(`${window.location.origin}/sitemap.xml`, '/sitemap.xml')}
                      className="rounded-lg px-2.5 py-1.5 text-[11px] font-semibold"
                      style={{
                        backgroundColor: 'var(--restavo-surface)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    >
                      Копировать
                    </button>
                    <a
                      href="/sitemap.xml"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold"
                      style={{
                        backgroundColor: 'var(--restavo-accent)',
                        color: 'var(--restavo-accent-contrast)',
                      }}
                    >
                      <span>Открыть</span>
                      <AppIcon name="externalLink" size={11} />
                    </a>
                  </div>
                </div>

                <div
                  className="flex items-center justify-between gap-3 rounded-xl p-3"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Инструкции для поисковых роботов
                    </div>
                    <div className="font-mono-tabular truncate text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      /robots.txt · закрыты /admin и /api/
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => copyText(`${window.location.origin}/robots.txt`, '/robots.txt')}
                      className="rounded-lg px-2.5 py-1.5 text-[11px] font-semibold"
                      style={{
                        backgroundColor: 'var(--restavo-surface)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    >
                      Копировать
                    </button>
                    <a
                      href="/robots.txt"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold"
                      style={{
                        backgroundColor: 'var(--restavo-accent)',
                        color: 'var(--restavo-accent-contrast)',
                      }}
                    >
                      <span>Открыть</span>
                      <AppIcon name="externalLink" size={11} />
                    </a>
                  </div>
                </div>
              </div>

              {/* Issues list */}
              <div className="restavo-surface space-y-2.5 p-4">
                <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Рекомендации по улучшению индексации ({seoReport.issues.length})
                </div>
                {seoReport.issues.length === 0 ? (
                  <div
                    className="rounded-xl p-5 text-center text-xs font-medium"
                    style={{ backgroundColor: 'rgba(16,185,129,0.1)', color: '#059669' }}
                  >
                    Проблем не обнаружено — все страницы, блюда и медиафайлы готовы к индексации.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {seoReport.issues.map((issue) => {
                      const badgeStyle =
                        issue.severity === 'error'
                          ? { backgroundColor: 'rgba(220,38,38,0.12)', color: '#DC2626', label: 'Ошибка' }
                          : issue.severity === 'warning'
                            ? { backgroundColor: 'rgba(217,119,6,0.14)', color: '#B45309', label: 'Внимание' }
                            : { backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)', label: 'Совет' };
                      return (
                        <div
                          key={issue.id}
                          className="flex flex-wrap items-start justify-between gap-3 rounded-xl p-3"
                          style={{
                            backgroundColor: 'var(--restavo-section)',
                            border: '1px solid var(--restavo-border)',
                          }}
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className="rounded-md px-2 py-0.5 text-[10px] font-bold"
                                style={{
                                  backgroundColor: badgeStyle.backgroundColor,
                                  color: badgeStyle.color,
                                }}
                              >
                                {badgeStyle.label}
                              </span>
                              <span className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                                {issue.entityLabel}
                              </span>
                            </div>
                            <div className="text-xs" style={{ color: 'var(--restavo-text)' }}>
                              {issue.message}
                            </div>
                            <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                              {issue.recommendation}
                            </div>
                          </div>

                          {issue.scope === 'page' && (
                            <button
                              type="button"
                              onClick={() => {
                                selectPageById(issue.entityId);
                                setSectionTab('pages');
                                setMode('edit');
                              }}
                              className="shrink-0 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold"
                              style={{
                                backgroundColor: 'var(--restavo-surface)',
                                border: '1px solid var(--restavo-border)',
                                color: 'var(--restavo-heading)',
                              }}
                            >
                              Исправить
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* Fullscreen Media Lightbox Viewer */}
      {lightboxAsset && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Просмотр изображения целиком"
          className="fixed inset-0 z-[130] flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs sm:p-8"
          onClick={() => setLightboxAsset(null)}
        >
          <div
            className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl shadow-2xl"
            style={{
              backgroundColor: 'var(--restavo-surface)',
              border: '1px solid var(--restavo-border)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-center justify-between gap-3 px-4 py-3"
              style={{ borderBottom: '1px solid var(--restavo-border)' }}
            >
              <div className="min-w-0">
                <div
                  className="font-mono-tabular truncate text-xs font-semibold"
                  style={{ color: 'var(--restavo-heading)' }}
                >
                  {lightboxAsset.filename}
                </div>
                <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  {formatBytes(lightboxAsset.sizeBytes)} · {lightboxAsset.mimeType}
                  {lightboxAsset.altText ? ` · Alt: ${lightboxAsset.altText}` : ''}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => copyText(lightboxAsset.url, lightboxAsset.url)}
                  className="rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  Копировать URL
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxAsset(null)}
                  aria-label="Закрыть просмотр"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-sm font-bold"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  ✕
                </button>
              </div>
            </div>
            <div
              className="flex flex-1 items-center justify-center overflow-auto p-4"
              style={{ backgroundColor: 'var(--restavo-section)' }}
            >
              <img
                src={lightboxAsset.url}
                alt={lightboxAsset.altText || lightboxAsset.filename}
                className="max-h-[74vh] max-w-full rounded-xl object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
