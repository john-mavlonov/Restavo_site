import React, { useCallback, useEffect, useState } from 'react';
import { Drawer } from '@mantine/core';
import { StarShineIcon } from '../icons/SolarIcons';
import { usePlatform } from '../../context/PlatformContext';
import { apiRequest, apiV1 } from '../../api/client';
import { ThemedSelect } from '../ui/ThemedSelect';

interface AiStrategistDrawerProps {
  opened: boolean;
  onClose: () => void;
}

const QUICK_PROMPTS = [
  'Проанализируй SLA по филиалам и найди узкие места кухни в пиковые часы.',
  'Какие акции сейчас лучше всего удерживают маржу и какую кампанию запустить для сегмента «Спящие»?',
  'Сделай ABC-аудит меню и предложи 3 комбо-набора для роста среднего чека на 15%.',
];

export function AiStrategistDrawer({ opened, onClose }: AiStrategistDrawerProps) {
  const { branches, orders, products, pages, promotions, customers, brandSettings, notifySuccess, notifyInfo, refreshAdminWorkspace } = usePlatform();
  const [drawerTab, setDrawerTab] = useState<'strategy' | 'patches'>('strategy');
  const [question, setQuestion] = useState(QUICK_PROMPTS[0]);
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<{ model: string; thinkingLevel: string } | null>(null);

  // Chapter 26: AI Gateway Patches & Undo state
  const [patchEntityType, setPatchEntityType] = useState<'product' | 'page'>('product');
  const [patchEntityId, setPatchEntityId] = useState<string>(products[0]?.id ?? '');
  const [patchInstruction, setPatchInstruction] = useState('Сделать описание более аппетитным и коротким для витрины');
  const [runs, setRuns] = useState<
    {
      id: string;
      entityType: string;
      entityId: string;
      model: string;
      status: 'proposed' | 'applied' | 'undone' | 'rejected';
      patch: Record<string, unknown>;
      createdAt: string;
    }[]
  >([]);
  const [patchBusy, setPatchBusy] = useState(false);

  const loadRuns = useCallback(async () => {
    try {
      const res = await apiV1.listAiGatewayRuns();
      setRuns(res.runs);
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    if (opened && drawerTab === 'patches') {
      void loadRuns();
    }
  }, [opened, drawerTab, loadRuns]);

  const handleProposePatch = async () => {
    const targetId = patchEntityId || (patchEntityType === 'product' ? products[0]?.id : pages[0]?.id) || '';
    if (!targetId) return;
    setPatchBusy(true);
    try {
      await apiV1.proposeAiPatch({
        entityType: patchEntityType,
        entityId: targetId,
        instruction: patchInstruction,
      });
      notifySuccess('AI-патч сформирован', 'Проверьте дифф ниже и нажмите «Применить»');
      await loadRuns();
    } catch (err) {
      notifyInfo('Ошибка AI Gateway', err instanceof Error ? err.message : undefined);
    } finally {
      setPatchBusy(false);
    }
  };

  const handleApplyPatch = async (runId: string) => {
    setPatchBusy(true);
    try {
      await apiV1.applyAiPatch(runId);
      notifySuccess('Патч применён в PostgreSQL', 'Доступен мгновенный откат Undo');
      await loadRuns();
      await refreshAdminWorkspace();
    } catch (err) {
      notifyInfo('Ошибка применения патча', err instanceof Error ? err.message : undefined);
    } finally {
      setPatchBusy(false);
    }
  };

  const handleUndoPatch = async (runId: string) => {
    setPatchBusy(true);
    try {
      await apiV1.undoAiPatch(runId);
      notifySuccess('Патч откачен (Undo)', 'Прежние значения восстановлены в PostgreSQL');
      await loadRuns();
      await refreshAdminWorkspace();
    } catch (err) {
      notifyInfo('Ошибка отката патча', err instanceof Error ? err.message : undefined);
    } finally {
      setPatchBusy(false);
    }
  };

  const runAnalysis = async (promptText?: string) => {
    const query = (promptText ?? question).trim();
    if (!query) return;
    setQuestion(query);
    setLoading(true);
    setError(null);

    try {
      const contextSnapshot = {
        brand: brandSettings.brandName,
        maxDiscountCapPercent: brandSettings.maxDiscountCapPercent,
        branches: branches.map((b) => ({
          name: b.name,
          status: b.status,
          prepMinutes: b.prepMinutes,
          zonesCount: b.zones.length,
        })),
        ordersSummary: {
          totalOrders: orders.length,
          revenueTotal: orders.reduce((s, o) => s + o.total, 0),
          avgSlaMin: Math.round(
            orders.reduce((s, o) => s + o.slaMinutes, 0) / Math.max(1, orders.length),
          ),
          byStatus: orders.reduce<Record<string, number>>((acc, o) => {
            acc[o.status] = (acc[o.status] ?? 0) + 1;
            return acc;
          }, {}),
        },
        productsCount: products.length,
        stoppedProducts: products.filter((p) => !p.inStock).map((p) => p.name),
        activePromotions: promotions
          .filter((p) => p.active)
          .map((p) => ({
            title: p.title,
            usageCount: p.usageCount,
            revenueAttributed: p.revenueAttributed,
          })),
        rfmSegments: customers.reduce<Record<string, number>>((acc, c) => {
          acc[c.segment] = (acc[c.segment] ?? 0) + 1;
          return acc;
        }, {}),
      };

      const data = await apiRequest<{
        answer: string;
        model: string;
        thinkingLevel: string;
      }>('/api/ai/strategy', {
        method: 'POST',
        auth: true,
        body: JSON.stringify({ question: query, contextSnapshot }),
      });

      setAnswer(data.answer);
      setMeta({ model: data.model, thinkingLevel: data.thinkingLevel });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Сетевая ошибка при обращении к серверу анализа.',
      );
      setAnswer(null);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="right"
      size="lg"
      title={
        <div className="flex items-center gap-2">
          <StarShineIcon size={19} style={{ color: 'var(--restavo-accent)' }} />
          <span className="font-semibold">AI-стратег доставки</span>
        </div>
      }
    >
      <div className="space-y-4 py-2">
        <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
          Анализирует текущие показатели филиалов, SLA кухни, стоп-лист, эффективность промо и RFM-базу в режиме глубокого рассуждения.
        </p>

        <div className="flex flex-col gap-1.5">
          {QUICK_PROMPTS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => void runAnalysis(preset)}
              disabled={loading}
              className="rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-text)',
              }}
            >
              {preset}
            </button>
          ))}
        </div>

        <div className="space-y-2">
          <label
            htmlFor="ai-strategy-query"
            className="block text-xs font-medium"
            style={{ color: 'var(--restavo-heading)' }}
          >
            Свой аналитический запрос
          </label>
          <textarea
            id="ai-strategy-query"
            rows={3}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Например: как снизить процент отмен в вечерний пик на Петроградской?"
            className="w-full rounded-xl p-3 text-sm outline-none"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          />
          <button
            type="button"
            onClick={() => void runAnalysis()}
            disabled={loading || !question.trim()}
            className="inline-flex h-10 items-center justify-center rounded-xl px-4 text-sm font-semibold transition-opacity disabled:opacity-50"
            style={{
              backgroundColor: 'var(--restavo-accent)',
              color: 'var(--restavo-accent-contrast)',
            }}
          >
            {loading ? 'Выполняется глубокий анализ…' : 'Запустить анализ'}
          </button>
        </div>

        {error && (
          <div
            className="rounded-xl p-3.5 text-xs leading-relaxed"
            style={{
              backgroundColor: 'rgba(220, 38, 38, 0.08)',
              border: '1px solid rgba(220, 38, 38, 0.25)',
              color: '#DC2626',
            }}
          >
            {error}
          </div>
        )}

        {answer && drawerTab === 'strategy' && (
          <div className="restavo-surface space-y-2 p-4">
            {meta && (
              <div className="text-[11px] font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
                {meta.model} · Thinking: {meta.thinkingLevel}
              </div>
            )}
            <div className="whitespace-pre-wrap text-sm leading-relaxed" style={{ color: 'var(--restavo-text)' }}>
              {answer}
            </div>
          </div>
        )}

        {/* Chapter 26: AI Gateway Patches & Undo Tab Switcher & Panel */}
        <div className="pt-3" style={{ borderTop: '1px solid var(--restavo-border)' }}>
          <div className="flex items-center justify-between gap-2 mb-3">
            <span className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              AI Gateway: Патчи в черновики и Undo (ARC-030)
            </span>
            <button
              type="button"
              onClick={() => setDrawerTab((t) => (t === 'patches' ? 'strategy' : 'patches'))}
              className="rounded-lg px-2.5 py-1 text-[11px] font-semibold"
              style={{
                backgroundColor: drawerTab === 'patches' ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
                color: drawerTab === 'patches' ? 'var(--restavo-accent)' : 'var(--restavo-heading)',
              }}
            >
              {drawerTab === 'patches' ? 'Свернуть патчи' : 'Открыть AI-патчи'}
            </button>
          </div>

          {drawerTab === 'patches' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <ThemedSelect
                  size="xs"
                  label="Сущность"
                  value={patchEntityType}
                  onChange={(v) => {
                    const nextType = v === 'page' ? 'page' : 'product';
                    setPatchEntityType(nextType);
                    setPatchEntityId(nextType === 'product' ? products[0]?.id ?? '' : pages[0]?.id ?? '');
                  }}
                  data={[
                    { value: 'product', label: 'Блюдо каталога' },
                    { value: 'page', label: 'Страница CMS (SEO)' },
                  ]}
                  allowDeselect={false}
                />
                <ThemedSelect
                  size="xs"
                  label="Объект"
                  value={patchEntityId}
                  onChange={(v) => v && setPatchEntityId(v)}
                  data={
                    patchEntityType === 'product'
                      ? products.map((p) => ({ value: p.id, label: p.name }))
                      : pages.map((pg) => ({ value: pg.id, label: pg.title }))
                  }
                  allowDeselect={false}
                />
              </div>

              <input
                type="text"
                value={patchInstruction}
                onChange={(e) => setPatchInstruction(e.target.value)}
                placeholder="Задача для AI-патча…"
                className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />

              <button
                type="button"
                disabled={patchBusy}
                onClick={() => void handleProposePatch()}
                className="h-9 w-full rounded-xl text-xs font-semibold disabled:opacity-50"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                {patchBusy ? 'Генерация патча…' : 'Сформировать AI-патч'}
              </button>

              <div className="space-y-2 max-h-[260px] overflow-y-auto">
                {runs.map((run) => (
                  <div
                    key={run.id}
                    className="rounded-xl p-3 space-y-2 text-xs"
                    style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {run.entityType}:{run.entityId}
                      </span>
                      <span className="font-semibold" style={{ color: run.status === 'applied' ? '#16A34A' : 'var(--restavo-muted)' }}>
                        {run.status}
                      </span>
                    </div>
                    <pre className="overflow-x-auto rounded-lg p-2 text-[11px]" style={{ backgroundColor: 'var(--restavo-surface)', color: 'var(--restavo-text)' }}>
                      {JSON.stringify(run.patch, null, 2)}
                    </pre>
                    <div className="flex items-center gap-2">
                      {(run.status === 'proposed' || run.status === 'undone') && (
                        <button
                          type="button"
                          disabled={patchBusy}
                          onClick={() => void handleApplyPatch(run.id)}
                          className="rounded-lg px-3 py-1 text-[11px] font-semibold"
                          style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
                        >
                          Применить патч
                        </button>
                      )}
                      {run.status === 'applied' && (
                        <button
                          type="button"
                          disabled={patchBusy}
                          onClick={() => void handleUndoPatch(run.id)}
                          className="rounded-lg px-3 py-1 text-[11px] font-semibold"
                          style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: '#DC2626' }}
                        >
                          Откатить (Undo)
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </Drawer>
  );
}
