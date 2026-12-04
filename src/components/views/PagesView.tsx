import React, { useCallback, useEffect, useState } from 'react';
import { AppIcon } from '../icons/AppIcon';
import { AddCircleIcon } from '../icons/SolarIcons';
import { usePlatform } from '../../context/PlatformContext';
import { apiRequest } from '../../api/client';
import type { ContentPage, ContentPageBlock, ContentPagePlacement, GuestReview } from '../../types/domain';
import { ThemedSelect } from '../ui/ThemedSelect';

const BLOCK_TYPE_LABELS: Record<ContentPageBlock['type'], string> = {
  summary: 'Коротко / Резюме',
  paragraph: 'Абзац текста',
  callout: 'Коллаут «Важно / Совет»',
  steps: 'Нумерованные шаги',
  table: 'Адаптивная таблица',
};

export function PagesView() {
  const { pages, setPages, notifySuccess } = usePlatform();
  const [sectionTab, setSectionTab] = useState<'pages' | 'reviews'>('pages');
  const [selectedId, setSelectedId] = useState<string>(pages[0]?.id ?? '');
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');

  // Guest Reviews moderation state
  const [reviews, setReviews] = useState<GuestReview[]>([]);
  const [loadingReviews, setLoadingReviews] = useState(false);
  const [reviewsError, setReviewsError] = useState<string | null>(null);
  const [togglingReviewId, setTogglingReviewId] = useState<string | null>(null);

  const loadReviews = useCallback(async () => {
    setLoadingReviews(true);
    setReviewsError(null);
    try {
      const res = await apiRequest<{ reviews: GuestReview[] }>('/api/admin/reviews', {
        auth: true,
      });
      setReviews(res.reviews);
    } catch (err) {
      setReviewsError(err instanceof Error ? err.message : 'Не удалось загрузить отзывы');
    } finally {
      setLoadingReviews(false);
    }
  }, []);

  useEffect(() => {
    loadReviews();
  }, [loadReviews]);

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
        `${review.authorName} · ${review.orderNumber}`,
      );
    } catch (err) {
      setReviewsError(err instanceof Error ? err.message : 'Не удалось обновить статус отзыва');
    } finally {
      setTogglingReviewId(null);
    }
  };

  const activePage = pages.find((p) => p.id === selectedId) ?? pages[0] ?? null;

  const updatePage = (patch: Partial<ContentPage>) => {
    if (!activePage) return;
    setPages((prev) => prev.map((p) => (p.id === activePage.id ? { ...p, ...patch, updatedAt: '01.12.2026' } : p)));
  };

  const createNewPage = () => {
    const fresh: ContentPage = {
      id: `pg-${Date.now()}`,
      title: 'Новая страница',
      slug: `page-${Date.now().toString().slice(-4)}`,
      status: 'draft',
      placement: 'footer',
      sortOrder: pages.length + 1,
      seoTitle: 'Новая страница — Kuro & Rice',
      seoDescription: '',
      updatedAt: '01.12.2026',
      blocks: [
        { id: `b-${Date.now()}`, type: 'summary', title: 'Краткое содержание', body: 'Добавьте ключевую информацию для гостей.' },
      ],
    };
    setPages((prev) => [...prev, fresh]);
    setSelectedId(fresh.id);
    setMode('edit');
    notifySuccess('Черновик страницы создан', fresh.title);
  };

  const addBlock = (type: ContentPageBlock['type']) => {
    if (!activePage) return;
    const block: ContentPageBlock = {
      id: `b-${Date.now()}`,
      type,
      title: BLOCK_TYPE_LABELS[type],
      body:
        type === 'steps'
          ? '1. Первый шаг\n2. Второй шаг\n3. Третий шаг'
          : type === 'table'
            ? 'Зона | Стоимость | Время\nЗелёная | 0 ₽ | 30 мин\nЖёлтая | 190 ₽ | 45 мин'
            : 'Текст структурного блока страницы...',
      tone: type === 'callout' ? 'tip' : undefined,
    };
    updatePage({ blocks: [...activePage.blocks, block] });
  };

  const publishedReviewsCount = reviews.filter((r) => r.published).length;
  const averageRating =
    reviews.length > 0
      ? (reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length).toFixed(1)
      : '5.0';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Страницы и контент (restavo-wysiwyg)
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Структурные страницы витрины, SEO-метаданные и модерация проверенных отзывов гостей
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            className="inline-flex rounded-xl p-1"
            style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
          >
            <button
              type="button"
              onClick={() => setSectionTab('pages')}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors"
              style={{
                backgroundColor: sectionTab === 'pages' ? 'var(--restavo-surface)' : 'transparent',
                color: sectionTab === 'pages' ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
              }}
            >
              Страницы витрины ({pages.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setSectionTab('reviews');
                loadReviews();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors"
              style={{
                backgroundColor: sectionTab === 'reviews' ? 'var(--restavo-surface)' : 'transparent',
                color: sectionTab === 'reviews' ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
              }}
            >
              <AppIcon name="chat" size={13} />
              <span>Отзывы гостей ({reviews.length})</span>
            </button>
          </div>

          {sectionTab === 'pages' ? (
            <button
              type="button"
              onClick={createNewPage}
              className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-semibold whitespace-nowrap"
              style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
            >
              <AddCircleIcon size={17} />
              <span>Создать страницу</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={loadReviews}
              disabled={loadingReviews}
              className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-semibold whitespace-nowrap"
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
        </div>
      </div>

      {sectionTab === 'reviews' ? (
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
                Скрыто
              </div>
              <div className="font-mono-tabular mt-1 text-2xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
                {reviews.length - publishedReviewsCount}
              </div>
            </div>
            <div className="restavo-surface p-4">
              <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Средняя оценка
              </div>
              <div className="font-mono-tabular mt-1 flex items-center gap-1.5 text-2xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
                <AppIcon name="star" size={18} className="fill-amber-400 text-amber-400" />
                <span>{averageRating}</span>
              </div>
            </div>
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
          ) : reviews.length === 0 ? (
            <div className="restavo-surface p-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Пока нет отзывов гостей. Они появятся здесь сразу после публикации с витрины.
            </div>
          ) : (
            <div className="space-y-3">
              {reviews.map((review) => (
                <article
                  key={review.id}
                  className="restavo-surface flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-0.5" aria-label={`Оценка ${review.rating} из 5`}>
                        {[1, 2, 3, 4, 5].map((star) => (
                          <AppIcon
                            name="star"
                            key={star}
                            size={13}
                            className={
                              star <= review.rating
                                ? 'fill-amber-400 text-amber-400'
                                : 'text-slate-300'
                            }
                          />
                        ))}
                      </span>
                      <span className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {review.authorName}
                      </span>
                      <span
                        className="font-mono-tabular rounded-md px-2 py-0.5 text-[11px] font-medium"
                        style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
                      >
                        {review.orderNumber}
                      </span>
                      {review.branchName && (
                        <span className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                          · {review.branchName}
                        </span>
                      )}
                      <span className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        · {review.createdAt}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-text)' }}>
                      {review.comment}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2.5 sm:pt-0.5">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={review.published}
                      disabled={togglingReviewId === review.id}
                      onClick={() => toggleReviewPublished(review)}
                      className="inline-flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-50"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    >
                      <span
                        className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
                        style={{
                          backgroundColor: review.published ? 'var(--restavo-accent)' : 'rgba(148,163,184,0.45)',
                        }}
                      >
                        <span
                          className="inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform"
                          style={{
                            transform: review.published ? 'translateX(18px)' : 'translateX(3px)',
                          }}
                        />
                      </span>
                      <span className="whitespace-nowrap">
                        {review.published ? 'На витрине' : 'Скрыт'}
                      </span>
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      ) : (
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Pages List */}
        <aside className="restavo-surface lg:col-span-4 p-3 space-y-1 h-fit">
          {pages.map((pg) => {
            const active = activePage?.id === pg.id;
            return (
              <button
                key={pg.id}
                type="button"
                onClick={() => setSelectedId(pg.id)}
                className="flex w-full flex-col rounded-xl px-3 py-2.5 text-left transition-colors"
                style={{ backgroundColor: active ? 'var(--restavo-accent-soft)' : 'transparent' }}
              >
                <span className="text-sm font-semibold" style={{ color: active ? 'var(--restavo-accent)' : 'var(--restavo-heading)' }}>
                  {pg.title}
                </span>
                <span className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  /{pg.slug} · {pg.status === 'published' ? 'Опубликована' : 'Черновик'} ·{' '}
                  {pg.placement === 'header' ? 'Шапка' : pg.placement === 'footer' ? 'Футер' : 'По ссылке'}
                </span>
              </button>
            );
          })}
        </aside>

        {/* Right WYSIWYG Block Editor */}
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
              </div>

              <div className="flex items-center gap-2">
                <div className="w-[175px]">
                  <ThemedSelect
                    size="xs"
                    aria-label="Место показа страницы"
                    value={activePage.placement}
                    onChange={(val) => val && updatePage({ placement: val as ContentPagePlacement })}
                    data={[
                      { value: 'header', label: 'В шапке' },
                      { value: 'footer', label: 'В футере' },
                      { value: 'hidden', label: 'Скрытая по ссылке' },
                    ]}
                    allowDeselect={false}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    updatePage({ status: activePage.status === 'published' ? 'draft' : 'published' });
                    notifySuccess('Статус страницы обновлён', activePage.title);
                  }}
                  className="h-9 rounded-xl px-3.5 text-xs font-semibold"
                  style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
                >
                  {activePage.status === 'published' ? 'Сохранить' : 'Опубликовать'}
                </button>
              </div>
            </div>

            {mode === 'edit' ? (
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
                      onChange={(e) => updatePage({ title: e.target.value })}
                      className="h-9 w-full rounded-xl px-3 text-sm outline-none"
                      style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                    />
                  </div>
                  <div>
                    <label htmlFor="pg-slug" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      ЧПУ URL (slug)
                    </label>
                    <input
                      id="pg-slug"
                      type="text"
                      value={activePage.slug}
                      onChange={(e) => updatePage({ slug: e.target.value })}
                      className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                      style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                    />
                  </div>
                </div>

                {/* Insert Block Toolbar */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-medium mr-1" style={{ color: 'var(--restavo-muted)' }}>
                    Вставить блок:
                  </span>
                  {(Object.keys(BLOCK_TYPE_LABELS) as ContentPageBlock['type'][]).map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => addBlock(type)}
                      className="rounded-lg px-2.5 py-1 text-xs font-medium"
                      style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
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
                          onClick={() => updatePage({ blocks: activePage.blocks.filter((b) => b.id !== block.id) })}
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
                          updatePage({
                            blocks: activePage.blocks.map((b) => (b.id === block.id ? { ...b, title: e.target.value } : b)),
                          })
                        }
                        placeholder="Подзаголовок блока"
                        aria-label="Подзаголовок блока"
                        className="h-8 w-full rounded-lg px-2.5 text-xs font-semibold outline-none"
                        style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                      />
                      <textarea
                        rows={3}
                        value={block.body}
                        onChange={(e) =>
                          updatePage({
                            blocks: activePage.blocks.map((b) => (b.id === block.id ? { ...b, body: e.target.value } : b)),
                          })
                        }
                        aria-label="Содержимое блока"
                        className="w-full rounded-lg p-2.5 text-xs outline-none"
                        style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-text)' }}
                      />
                    </div>
                  ))}
                </div>

                {/* SEO Panel */}
                <div className="space-y-2.5 pt-3" style={{ borderTop: '1px solid var(--restavo-border)' }}>
                  <div className="text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                    SEO-настройки страницы
                  </div>
                  <input
                    type="text"
                    value={activePage.seoTitle}
                    onChange={(e) => updatePage({ seoTitle: e.target.value })}
                    placeholder="SEO Title"
                    aria-label="SEO Title"
                    className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                  />
                  <textarea
                    rows={2}
                    value={activePage.seoDescription}
                    onChange={(e) => updatePage({ seoDescription: e.target.value })}
                    placeholder="SEO Description"
                    aria-label="SEO Description"
                    className="w-full rounded-xl p-3 text-xs outline-none"
                    style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                  />
                </div>
              </div>
            ) : (
              <article className="space-y-4">
                <h3 className="text-2xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
                  {activePage.title}
                </h3>
                {activePage.blocks.map((block) => (
                  <div
                    key={block.id}
                    className={block.type === 'summary' || block.type === 'callout' ? 'restavo-section-bg p-4 space-y-1' : 'space-y-1'}
                  >
                    {block.title && (
                      <div className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {block.title}
                      </div>
                    )}
                    <div className="whitespace-pre-wrap text-sm leading-relaxed" style={{ color: 'var(--restavo-text)' }}>
                      {block.body}
                    </div>
                  </div>
                ))}
              </article>
            )}
          </section>
        )}
      </div>
      )}
    </div>
  );
}
