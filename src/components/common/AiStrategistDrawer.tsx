import React, { useState } from 'react';
import { Drawer } from '@mantine/core';
import { StarShineIcon } from '../icons/SolarIcons';
import { usePlatform } from '../../context/PlatformContext';
import { apiRequest } from '../../api/client';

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
  const { branches, orders, products, promotions, customers, brandSettings } = usePlatform();
  const [question, setQuestion] = useState(QUICK_PROMPTS[0]);
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [metaInfo, setMetaInfo] = useState<{ model: string; thinkingLevel: string } | null>(null);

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
          avgSlaMin: Math.round(orders.reduce((s, o) => s + o.slaMinutes, 0) / Math.max(1, orders.length)),
          byStatus: orders.reduce<Record<string, number>>((acc, o) => {
            acc[o.status] = (acc[o.status] ?? 0) + 1;
            return acc;
          }, {}),
        },
        productsCount: products.length,
        stoppedProducts: products.filter((p) => !p.inStock).map((p) => p.name),
        activePromotions: promotions.filter((p) => p.active).map((p) => ({
          title: p.title,
          usageCount: p.usageCount,
          revenueAttributed: p.revenueAttributed,
        })),
        rfmSegments: customers.reduce<Record<string, number>>((acc, c) => {
          acc[c.segment] = (acc[c.segment] ?? 0) + 1;
          return acc;
        }, {}),
      };

      const data = await apiRequest<{ answer: string; model: string; thinkingLevel: string }>(
        '/api/ai/strategy',
        {
          method: 'POST',
          auth: true,
          body: JSON.stringify({ question: query, contextSnapshot }),
        },
      );
      setAnswer(data.answer);
      setMetaInfo({ model: data.model, thinkingLevel: data.thinkingLevel });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Сетевая ошибка при обращении к серверу анализа.');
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
          <StarShineIcon size={20} style={{ color: 'var(--restavo-accent)' }} />
          <span className="font-semibold">Аналитик сети (Глубокое рассуждение)</span>
        </div>
      }
    >
      <div className="space-y-4 py-2">
        <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
          Анализирует текущие показатели филиалов, SLA кухни, стоп-лист, эффективность промо и RFM-базу в режиме высокого уровня рассуждений.
        </p>

        <div className="space-y-1.5">
          <div className="text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
            Готовые сценарии аудита
          </div>
          <div className="flex flex-col gap-1.5">
            {QUICK_PROMPTS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => runAnalysis(preset)}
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
        </div>

        <div className="space-y-2">
          <label htmlFor="ai-strategy-query" className="block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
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
            onClick={() => runAnalysis()}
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

        {answer && (
          <div className="restavo-surface space-y-2 p-4">
            {metaInfo && (
              <div className="text-[11px] font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
                Модель: {metaInfo.model} · Thinking: {metaInfo.thinkingLevel}
              </div>
            )}
            <div className="whitespace-pre-wrap text-sm leading-relaxed" style={{ color: 'var(--restavo-text)' }}>
              {answer}
            </div>
          </div>
        )}
      </div>
    </Drawer>
  );
}
