import React, { useMemo, useState } from 'react';
import { Drawer } from '@mantine/core';
import {
  AddCircleIcon,
  CheckCircleIcon,
  DangerTriangleIcon,
  GiftIcon,
  StarShineIcon,
  TrashBinTrashIcon,
} from '../icons/SolarIcons';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';
import { ThemedSelect } from '../ui/ThemedSelect';
import { TimeWheelInput } from '../ui/TimeWheelInput';
import { apiV1 } from '../../api/client';
import { describePromotionRule } from '../../utils/commerceEngine';
import { PROMOTION_TEMPLATES_12 } from '../../utils/promotionAstEngine';
import type {
  Branch,
  Category,
  FulfillmentType,
  Product,
  PromotionAiDraftResult,
  PromotionBuyGetConfig,
  PromotionConditionField,
  PromotionConditionGroup,
  PromotionConditionLeaf,
  PromotionConditionNode,
  PromotionConditionOperator,
  PromotionDiscountBase,
  PromotionGiftConfig,
  PromotionMechanic,
  PromotionRule,
  PromotionStacking,
  PromotionStatus,
  PromotionVisibility,
  RfmSegment,
} from '../../types/domain';

interface PromotionAstBuilderDrawerProps {
  opened: boolean;
  onClose: () => void;
  editingPromoId: string | null;
  draftPromo: Partial<PromotionRule>;
  setDraftPromo: React.Dispatch<React.SetStateAction<Partial<PromotionRule>>>;
  onSave: () => Promise<void>;
  saving: boolean;
  branches: Branch[];
  categories: Category[];
  products: Product[];
  maxDiscountCapPercent: number;
  compatibilityGroups: { id: string; name: string }[];
  notifyInfo: (msg: string) => void;
}

const MECHANIC_OPTIONS: { value: PromotionMechanic; label: string }[] = [
  { value: 'percent_discount', label: 'Скидка % на чек или категории' },
  { value: 'fixed_discount', label: 'Фиксированная скидка ₽ (попозиционно)' },
  { value: 'pickup_discount', label: 'Скидка на самовывоз' },
  { value: 'gift_from_amount', label: 'Подарок к заказу (фикс / выбор / мульти)' },
  { value: 'n_plus_one', label: 'Механика N+M (2+1 / кросс-награда)' },
  { value: 'first_order', label: 'Скидка на первый заказ' },
  { value: 'birthday', label: 'Скидка имениннику (±7 дней)' },
  { value: 'happy_hours', label: 'Счастливые часы по расписанию' },
  { value: 'free_delivery', label: 'Бесплатная доставка' },
  { value: 'combo_fixed', label: 'Комбо-скидка по фикс. цене' },
  { value: 'double_cashback', label: 'Повышенный кэшбэк баллами' },
  { value: 'partner_promo', label: 'Партнёрский / закрытый промокод' },
];

const STATUS_OPTIONS: { value: PromotionStatus; label: string }[] = [
  { value: 'active', label: 'Активна' },
  { value: 'draft', label: 'Черновик' },
  { value: 'paused', label: 'На паузе' },
  { value: 'ended', label: 'Завершена' },
  { value: 'archived', label: 'Архив' },
];

const AST_FIELD_OPTIONS: { value: PromotionConditionField; label: string }[] = [
  { value: 'subtotal', label: 'Сумма корзины (₽)' },
  { value: 'item_count', label: 'Кол-во позиций' },
  { value: 'branch', label: 'Филиал' },
  { value: 'fulfillment', label: 'Способ получения' },
  { value: 'category', label: 'Категория в корзине' },
  { value: 'product', label: 'Блюдо в корзине' },
  { value: 'rfm_segment', label: 'RFM-сегмент гостя' },
  { value: 'orders_count', label: 'Кол-во прошлых заказов' },
  { value: 'birthday_window', label: 'Окно дня рождения' },
  { value: 'payment_method', label: 'Способ оплаты' },
  { value: 'source_channel', label: 'Канал заказа' },
];

const AST_OPERATOR_OPTIONS: { value: PromotionConditionOperator; label: string }[] = [
  { value: 'gte', label: '≥ (не менее)' },
  { value: 'lte', label: '≤ (не более)' },
  { value: 'eq', label: '= (равно)' },
  { value: 'neq', label: '≠ (не равно)' },
  { value: 'in', label: 'входит в список' },
  { value: 'not_in', label: 'не входит в список' },
  { value: 'is_true', label: 'истина (да)' },
];

const WEEKDAYS = [
  { id: 1, label: 'Пн' },
  { id: 2, label: 'Вт' },
  { id: 3, label: 'Ср' },
  { id: 4, label: 'Чт' },
  { id: 5, label: 'Пт' },
  { id: 6, label: 'Сб' },
  { id: 7, label: 'Вс' },
];

const RFM_SEGMENTS: { id: RfmSegment; label: string }[] = [
  { id: 'vip', label: 'VIP' },
  { id: 'loyal', label: 'Постоянные' },
  { id: 'active', label: 'Активные' },
  { id: 'new', label: 'Новые' },
  { id: 'cooling', label: 'Остывающие' },
  { id: 'sleeping', label: 'Спящие' },
  { id: 'lost', label: 'Потерянные' },
  { id: 'birthday_week', label: 'Именинники' },
];

function createDefaultLeaf(idx: number): PromotionConditionLeaf {
  return {
    kind: 'leaf',
    id: `cond-${Date.now()}-${idx}`,
    field: 'subtotal',
    operator: 'gte',
    numberValue: 1000,
  };
}

function createDefaultRootAst(): PromotionConditionGroup {
  return {
    kind: 'group',
    id: 'root',
    logic: 'AND',
    nodes: [],
  };
}

function updateGroupNode(
  root: PromotionConditionGroup,
  targetId: string,
  updater: (group: PromotionConditionGroup) => PromotionConditionGroup,
): PromotionConditionGroup {
  if (root.id === targetId) return updater(root);
  return {
    ...root,
    nodes: root.nodes.map((node) =>
      node.kind === 'group' ? updateGroupNode(node, targetId, updater) : node,
    ),
  };
}

export function PromotionAstBuilderDrawer({
  opened,
  onClose,
  editingPromoId,
  draftPromo,
  setDraftPromo,
  onSave,
  saving,
  branches,
  categories,
  products,
  maxDiscountCapPercent,
  compatibilityGroups,
  notifyInfo,
}: PromotionAstBuilderDrawerProps) {
  const [aiBrief, setAiBrief] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiSuggestion, setAiSuggestion] = useState<PromotionAiDraftResult | null>(null);
  const [showTemplates, setShowTemplates] = useState(!editingPromoId);

  const rootAst: PromotionConditionGroup = useMemo(
    () => draftPromo.conditionAst ?? createDefaultRootAst(),
    [draftPromo.conditionAst],
  );

  const scope = draftPromo.scope ?? {};

  const applyTemplate = (templateId: string) => {
    const tpl = PROMOTION_TEMPLATES_12.find((t) => t.id === templateId);
    if (!tpl) return;
    setDraftPromo((prev) => ({
      ...prev,
      ...tpl.draft,
      branchIds: prev.branchIds ?? [],
      categoryIds: tpl.draft.categoryIds ?? [],
      rfmSegments: tpl.draft.rfmSegments ?? [],
      daysOfWeek: tpl.draft.daysOfWeek ?? [],
    }));
    notifyInfo(`Шаблон «${tpl.name}» загружен в конструктор.`);
  };

  const handleGenerateAiDraft = async () => {
    if (aiBrief.trim().length < 4) {
      setAiError('Опишите желаемую акцию (минимум 4 символа).');
      return;
    }
    setAiBusy(true);
    setAiError(null);
    setAiSuggestion(null);
    try {
      const res = await apiV1.suggestPromotionAi({
        brief: aiBrief.trim(),
        branchNames: branches.map((b) => b.name),
        categoryNames: categories.map((c) => c.name),
        maxMarginDiscountPercent: maxDiscountCapPercent,
      });
      setAiSuggestion(res.draft);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Не удалось сгенерировать черновик акции.');
    } finally {
      setAiBusy(false);
    }
  };

  const handleConfirmApplyAiDraft = () => {
    if (!aiSuggestion) return;
    setDraftPromo((prev) => ({
      ...prev,
      title: aiSuggestion.title,
      mechanic: aiSuggestion.mechanic,
      visibility: aiSuggestion.visibility,
      value: aiSuggestion.value,
      minSubtotal: aiSuggestion.minSubtotal,
      fulfillment: aiSuggestion.fulfillment,
      stacking: aiSuggestion.stacking,
      discountBase: aiSuggestion.discountBase,
      compatibilityGroup: aiSuggestion.compatibilityGroup,
      code: aiSuggestion.code ?? '',
      daysOfWeek: aiSuggestion.daysOfWeek ?? [],
      timeFrom: aiSuggestion.timeFrom ?? '',
      timeTo: aiSuggestion.timeTo ?? '',
      rfmSegments: aiSuggestion.rfmSegments ?? [],
      scope: aiSuggestion.scope ?? prev.scope,
      conditionAst: aiSuggestion.conditionAst ?? prev.conditionAst,
      buyGetConfig: aiSuggestion.buyGetConfig ?? prev.buyGetConfig,
    }));
    notifyInfo('ИИ-черновик перенесён в форму. Проверьте параметры и нажмите «Опубликовать».');
    setAiSuggestion(null);
  };

  const toggleIdInArray = (list: string[] | undefined, id: string, checked: boolean): string[] => {
    const set = new Set(list ?? []);
    if (checked) set.add(id);
    else set.delete(id);
    return Array.from(set);
  };

  const updateAst = (nextAst: PromotionConditionGroup) => {
    setDraftPromo((prev) => ({ ...prev, conditionAst: nextAst }));
  };

  const renderAstGroup = (group: PromotionConditionGroup, depth: number, parentId?: string) => (
    <div
      key={group.id}
      className="space-y-2 rounded-xl p-3"
      style={{
        backgroundColor: depth === 0 ? 'var(--restavo-section)' : 'var(--restavo-surface)',
        border: '1px solid var(--restavo-border)',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
            {depth === 0 ? 'Корневая группа условий:' : 'Вложенная группа:'}
          </span>
          <div className="inline-flex rounded-lg p-0.5" style={{ border: '1px solid var(--restavo-border)' }}>
            {(['AND', 'OR'] as const).map((logic) => (
              <button
                key={logic}
                type="button"
                onClick={() =>
                  updateAst(updateGroupNode(rootAst, group.id, (g) => ({ ...g, logic })))
                }
                className="rounded-md px-2 py-0.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: group.logic === logic ? 'var(--restavo-accent)' : 'transparent',
                  color:
                    group.logic === logic
                      ? 'var(--restavo-accent-contrast)'
                      : 'var(--restavo-muted)',
                }}
              >
                {logic === 'AND' ? 'И (все)' : 'ИЛИ (любое)'}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              updateAst(
                updateGroupNode(rootAst, group.id, (g) => ({
                  ...g,
                  nodes: [...g.nodes, createDefaultLeaf(g.nodes.length + 1)],
                })),
              )
            }
            className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold"
            style={{
              backgroundColor: 'var(--restavo-accent-soft)',
              color: 'var(--restavo-accent)',
            }}
          >
            <AddCircleIcon size={13} />
            <span>Условие</span>
          </button>
          {depth < 2 && (
            <button
              type="button"
              onClick={() =>
                updateAst(
                  updateGroupNode(rootAst, group.id, (g) => ({
                    ...g,
                    nodes: [
                      ...g.nodes,
                      {
                        kind: 'group',
                        id: `grp-${Date.now()}-${g.nodes.length}`,
                        logic: g.logic === 'AND' ? 'OR' : 'AND',
                        nodes: [createDefaultLeaf(1)],
                      },
                    ],
                  })),
                )
              }
              className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <span>+ Подгруппа</span>
            </button>
          )}
          {parentId && (
            <button
              type="button"
              onClick={() =>
                updateAst(
                  updateGroupNode(rootAst, parentId, (pg) => ({
                    ...pg,
                    nodes: pg.nodes.filter((n) => n.id !== group.id),
                  })),
                )
              }
              aria-label="Удалить подгруппу"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-red-600"
              style={{ border: '1px solid var(--restavo-border)' }}
            >
              <TrashBinTrashIcon size={13} />
            </button>
          )}
        </div>
      </div>

      {group.nodes.length === 0 ? (
        <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
          Нет дополнительных AST-условий (применяются базовые фильтры ниже).
        </div>
      ) : (
        <div className="space-y-2">
          {group.nodes.map((node: PromotionConditionNode) => {
            if (node.kind === 'group') {
              return renderAstGroup(node, depth + 1, group.id);
            }
            const isNumeric =
              node.field === 'subtotal' ||
              node.field === 'item_count' ||
              node.field === 'orders_count';
            const isBool = node.field === 'birthday_window';
            const updateLeaf = (patch: Partial<PromotionConditionLeaf>) => {
              updateAst(
                updateGroupNode(rootAst, group.id, (g) => ({
                  ...g,
                  nodes: g.nodes.map((n) => (n.id === node.id ? { ...node, ...patch } : n)),
                })),
              );
            };
            return (
              <div
                key={node.id}
                className="grid grid-cols-1 gap-2 rounded-lg p-2 sm:grid-cols-12"
                style={{
                  backgroundColor: 'var(--restavo-surface)',
                  border: '1px solid var(--restavo-border)',
                }}
              >
                <div className="sm:col-span-4">
                  <ThemedSelect
                    size="xs"
                    value={node.field}
                    onChange={(v) => {
                      if (!v) return;
                      const nextField = v as PromotionConditionField;
                      updateLeaf({
                        field: nextField,
                        operator:
                          nextField === 'birthday_window'
                            ? 'is_true'
                            : nextField === 'subtotal' ||
                                nextField === 'item_count' ||
                                nextField === 'orders_count'
                              ? 'gte'
                              : 'in',
                      });
                    }}
                    data={AST_FIELD_OPTIONS}
                    allowDeselect={false}
                  />
                </div>
                <div className="sm:col-span-3">
                  <ThemedSelect
                    size="xs"
                    value={node.operator}
                    onChange={(v) => v && updateLeaf({ operator: v as PromotionConditionOperator })}
                    data={AST_OPERATOR_OPTIONS}
                    allowDeselect={false}
                  />
                </div>
                <div className="sm:col-span-4">
                  {isNumeric ? (
                    <input
                      type="number"
                      value={node.numberValue ?? 0}
                      onChange={(e) => updateLeaf({ numberValue: Number(e.target.value) || 0 })}
                      className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  ) : isBool ? (
                    <ThemedSelect
                      size="xs"
                      value={String(node.booleanValue ?? true)}
                      onChange={(v) => updateLeaf({ booleanValue: v !== 'false' })}
                      data={[
                        { value: 'true', label: 'Да (в окне ДР)' },
                        { value: 'false', label: 'Нет' },
                      ]}
                      allowDeselect={false}
                    />
                  ) : (
                    <input
                      type="text"
                      value={(node.values ?? []).join(', ')}
                      onChange={(e) =>
                        updateLeaf({
                          values: e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      placeholder="ID через запятую (напр. pickup, vip)"
                      className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  )}
                </div>
                <div className="flex items-center justify-end sm:col-span-1">
                  <button
                    type="button"
                    onClick={() =>
                      updateAst(
                        updateGroupNode(rootAst, group.id, (g) => ({
                          ...g,
                          nodes: g.nodes.filter((n) => n.id !== node.id),
                        })),
                      )
                    }
                    aria-label="Удалить условие"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-600"
                    style={{ border: '1px solid var(--restavo-border)' }}
                  >
                    <TrashBinTrashIcon size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const giftConfig: PromotionGiftConfig = draftPromo.giftConfig ?? {
    mode: 'fixed',
    giftOptions: draftPromo.giftProductId ? [{ productId: draftPromo.giftProductId }] : [],
    maxGifts: 1,
    modifiersPolicy: 'paid',
    autoRemoveOnConditionLoss: true,
    autoReplaceIfOutOfStock: true,
  };

  const buyGetConfig: PromotionBuyGetConfig = draftPromo.buyGetConfig ?? {
    buyQty: 2,
    getQty: 1,
    rewardDiscountType: 'free',
    rewardDiscountValue: 100,
    targetStrategy: 'cheapest',
    maxRepeats: 3,
  };

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="right"
      size="xl"
      title={
        editingPromoId
          ? 'Редактирование акции (AST-конструктор)'
          : 'Конструктор акций (AST, 12 шаблонов и ИИ)'
      }
    >
      <div className="space-y-5 py-2 text-xs">
        {/* Live Preview Summary */}
        <div
          className="rounded-xl p-3.5"
          style={{
            backgroundColor: 'var(--restavo-accent-soft)',
            border: '1px solid var(--restavo-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold" style={{ color: 'var(--restavo-accent)' }}>
              Как увидит и рассчитает система
            </span>
            <span className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
              {(draftPromo.visibility ?? 'public') === 'public' ? 'Публичная на витрине' : 'Приватная (код/сегмент)'}
            </span>
          </div>
          <div className="mt-1 text-sm font-medium" style={{ color: 'var(--restavo-heading)' }}>
            {describePromotionRule(draftPromo)}
          </div>
        </div>

        {/* 12 Ready-to-use Templates Strip */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              12 готовых шаблонов механик (AST)
            </span>
            <button
              type="button"
              onClick={() => setShowTemplates((v) => !v)}
              className="text-[11px] font-semibold"
              style={{ color: 'var(--restavo-accent)' }}
            >
              {showTemplates ? 'Свернуть шаблоны' : 'Показать 12 шаблонов'}
            </button>
          </div>
          {showTemplates && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {PROMOTION_TEMPLATES_12.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => applyTemplate(tpl.id)}
                  className="rounded-xl p-2.5 text-left transition-colors"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                  }}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {tpl.name}
                    </span>
                    <span
                      className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{
                        backgroundColor: 'var(--restavo-accent-soft)',
                        color: 'var(--restavo-accent)',
                      }}
                    >
                      {tpl.badge}
                    </span>
                  </div>
                  <div className="mt-1 line-clamp-2 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    {tpl.summary}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Gemini AI Draft Generator (strict manual confirmation) */}
        <div
          className="space-y-2.5 rounded-xl p-3.5"
          style={{
            backgroundColor: 'var(--restavo-section)',
            border: '1px solid var(--restavo-border)',
          }}
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            <StarShineIcon size={15} />
            <span>ИИ-генератор черновика акции (Gemini)</span>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={aiBrief}
              onChange={(e) => setAiBrief(e.target.value)}
              placeholder="Например: скидка 15% в будни с 12 до 16 на роллы от 1200 ₽, без суммирования с промокодами"
              className="h-9 flex-1 rounded-xl px-3 text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
            <button
              type="button"
              disabled={aiBusy}
              onClick={() => void handleGenerateAiDraft()}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              <StarShineIcon size={14} />
              <span>{aiBusy ? 'Генерируем…' : 'Собрать черновик'}</span>
            </button>
          </div>
          {aiError && (
            <div className="flex items-start gap-1.5 rounded-lg p-2 text-[11px] text-amber-600" style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)' }}>
              <DangerTriangleIcon size={14} className="mt-0.5 shrink-0" />
              <span>{aiError}</span>
            </div>
          )}
          {aiSuggestion && (
            <div
              className="space-y-2 rounded-xl p-3"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                border: '1px solid var(--restavo-accent)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Предложенный черновик: {aiSuggestion.title}
                </div>
                <button
                  type="button"
                  onClick={handleConfirmApplyAiDraft}
                  className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold"
                  style={{
                    backgroundColor: 'var(--restavo-accent)',
                    color: 'var(--restavo-accent-contrast)',
                  }}
                >
                  <CheckCircleIcon size={13} />
                  <span>Применить в форму</span>
                </button>
              </div>
              <div className="text-[11px]" style={{ color: 'var(--restavo-text)' }}>
                {aiSuggestion.rationale}
              </div>
              {aiSuggestion.warnings.length > 0 && (
                <div className="text-[11px] text-amber-600">
                  Риски маржи: {aiSuggestion.warnings.join(' · ')}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Section 1: Core Parameters, Status & Visibility */}
        <div className="space-y-3 pt-1" style={{ borderTop: '1px solid var(--restavo-border)' }}>
          <div className="font-semibold" style={{ color: 'var(--restavo-muted)' }}>
            1. Основные параметры, статус и видимость
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="ast-title" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Название акции
              </label>
              <input
                id="ast-title"
                type="text"
                value={draftPromo.title ?? ''}
                onChange={(e) => setDraftPromo({ ...draftPromo, title: e.target.value })}
                placeholder="Например: Скидка 300 ₽ от 1 500 ₽"
                className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
            <ThemedSelect
              label="Механика"
              size="xs"
              value={draftPromo.mechanic ?? 'percent_discount'}
              onChange={(v) => v && setDraftPromo({ ...draftPromo, mechanic: v as PromotionMechanic })}
              data={MECHANIC_OPTIONS}
              allowDeselect={false}
            />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <ThemedSelect
              label="Статус"
              size="xs"
              value={draftPromo.status ?? (draftPromo.active === false ? 'paused' : 'active')}
              onChange={(v) => {
                if (!v) return;
                const st = v as PromotionStatus;
                setDraftPromo({ ...draftPromo, status: st, active: st === 'active' });
              }}
              data={STATUS_OPTIONS}
              allowDeselect={false}
            />
            <ThemedSelect
              label="Видимость"
              size="xs"
              value={draftPromo.visibility ?? 'public'}
              onChange={(v) => v && setDraftPromo({ ...draftPromo, visibility: v as PromotionVisibility })}
              data={[
                { value: 'public', label: 'Публичная (витрина)' },
                { value: 'private', label: 'Приватная (код/сегмент)' },
              ]}
              allowDeselect={false}
            />
            <div>
              <label htmlFor="ast-val" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Значение (% / ₽ / ×)
              </label>
              <input
                id="ast-val"
                type="number"
                min={0}
                value={draftPromo.value ?? 0}
                onChange={(e) => setDraftPromo({ ...draftPromo, value: Number(e.target.value) || 0 })}
                className="font-mono-tabular h-[34px] w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
            <div>
              <label htmlFor="ast-min" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Мин. чек (₽)
              </label>
              <input
                id="ast-min"
                type="number"
                min={0}
                value={draftPromo.minSubtotal ?? 0}
                onChange={(e) => setDraftPromo({ ...draftPromo, minSubtotal: Number(e.target.value) || 0 })}
                className="font-mono-tabular h-[34px] w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="ast-code" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Промокод (пусто = авто)
              </label>
              <input
                id="ast-code"
                type="text"
                value={draftPromo.code ?? ''}
                onChange={(e) => setDraftPromo({ ...draftPromo, code: e.target.value.toUpperCase() })}
                placeholder="WELCOME15"
                className="font-mono-tabular h-[34px] w-full rounded-xl px-3 text-xs uppercase outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
            <ThemedSelect
              label="Способ получения"
              size="xs"
              value={draftPromo.fulfillment ?? 'all'}
              onChange={(v) =>
                v && setDraftPromo({ ...draftPromo, fulfillment: v as 'all' | FulfillmentType })
              }
              data={[
                { value: 'all', label: 'Доставка и самовывоз' },
                { value: 'delivery', label: 'Только доставка' },
                { value: 'pickup', label: 'Только самовывоз' },
              ]}
              allowDeselect={false}
            />
            <ThemedSelect
              label="Группа совместимости"
              size="xs"
              value={draftPromo.compatibilityGroup ?? 'general'}
              onChange={(v) => v && setDraftPromo({ ...draftPromo, compatibilityGroup: v })}
              data={compatibilityGroups.map((g) => ({ value: g.id, label: g.name }))}
              allowDeselect={false}
            />
          </div>
        </div>

        {/* Section 2: Recursive Condition AST Tree */}
        <div className="space-y-2 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
          <div className="font-semibold" style={{ color: 'var(--restavo-muted)' }}>
            2. Дерево условий AST (AND / OR)
          </div>
          {renderAstGroup(rootAst, 0)}
        </div>

        {/* Section 3: Scope Include / Exclude (ARC-094 Per-Line Allocation) */}
        <div className="space-y-3 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
          <div className="font-semibold" style={{ color: 'var(--restavo-muted)' }}>
            3. Область действия и исключения категорий (попозиционное распределение скидки)
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 rounded-xl p-3" style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}>
              <div className="text-[11px] font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Включить только категории (пусто = все)
              </div>
              <div className="grid max-h-32 grid-cols-2 gap-1.5 overflow-y-auto">
                {categories.map((cat) => (
                  <ThemedCheckbox
                    key={`inc-${cat.id}`}
                    size="sm"
                    label={cat.name}
                    checked={(scope.includeCategoryIds ?? []).includes(cat.id)}
                    onChange={(checked) =>
                      setDraftPromo((prev) => ({
                        ...prev,
                        scope: {
                          ...(prev.scope ?? {}),
                          includeCategoryIds: toggleIdInArray(prev.scope?.includeCategoryIds, cat.id, checked),
                        },
                      }))
                    }
                  />
                ))}
              </div>
            </div>
            <div className="space-y-1.5 rounded-xl p-3" style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}>
              <div className="text-[11px] font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Исключить категории (0 ₽ скидки, полная база кэшбэка)
              </div>
              <div className="grid max-h-32 grid-cols-2 gap-1.5 overflow-y-auto">
                {categories.map((cat) => (
                  <ThemedCheckbox
                    key={`exc-${cat.id}`}
                    size="sm"
                    label={cat.name}
                    checked={(scope.excludeCategoryIds ?? []).includes(cat.id)}
                    onChange={(checked) =>
                      setDraftPromo((prev) => ({
                        ...prev,
                        scope: {
                          ...(prev.scope ?? {}),
                          excludeCategoryIds: toggleIdInArray(prev.scope?.excludeCategoryIds, cat.id, checked),
                        },
                      }))
                    }
                  />
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Section 4A: Gift Configurator (ARC-097) */}
        {draftPromo.mechanic === 'gift_from_amount' && (
          <div className="space-y-3 rounded-xl p-3.5" style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}>
            <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              <GiftIcon size={15} />
              <span>Настройки подарка (фикс / выбор / автоудаление)</span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <ThemedSelect
                label="Режим подарка"
                size="xs"
                value={giftConfig.mode}
                onChange={(v) =>
                  v &&
                  setDraftPromo((prev) => ({
                    ...prev,
                    giftConfig: { ...giftConfig, mode: v as PromotionGiftConfig['mode'] },
                  }))
                }
                data={[
                  { value: 'fixed', label: 'Фиксированный подарок' },
                  { value: 'choice', label: 'Подарок на выбор' },
                  { value: 'multi', label: 'Мультиподарок' },
                ]}
                allowDeselect={false}
              />
              <ThemedSelect
                label="Модификаторы в подарке"
                size="xs"
                value={giftConfig.modifiersPolicy}
                onChange={(v) =>
                  v &&
                  setDraftPromo((prev) => ({
                    ...prev,
                    giftConfig: { ...giftConfig, modifiersPolicy: v as 'free' | 'paid' },
                  }))
                }
                data={[
                  { value: 'paid', label: 'Платные (доплата гостя)' },
                  { value: 'free', label: 'Бесплатные' },
                ]}
                allowDeselect={false}
              />
              <div>
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Макс. подарков
                </label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={giftConfig.maxGifts}
                  onChange={(e) =>
                    setDraftPromo((prev) => ({
                      ...prev,
                      giftConfig: { ...giftConfig, maxGifts: Math.max(1, Number(e.target.value) || 1) },
                    }))
                  }
                  className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-4">
              <ThemedCheckbox
                size="sm"
                label="Автоматически удалять при падении суммы ниже порога"
                checked={giftConfig.autoRemoveOnConditionLoss}
                onChange={(checked) =>
                  setDraftPromo((prev) => ({
                    ...prev,
                    giftConfig: { ...giftConfig, autoRemoveOnConditionLoss: checked },
                  }))
                }
              />
              <ThemedCheckbox
                size="sm"
                label="Автозамена подарка при стоп-листе"
                checked={giftConfig.autoReplaceIfOutOfStock}
                onChange={(checked) =>
                  setDraftPromo((prev) => ({
                    ...prev,
                    giftConfig: { ...giftConfig, autoReplaceIfOutOfStock: checked },
                  }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Подарочные позиции (выберите 1 или несколько для режима «выбор / автозамена»):
              </div>
              <div className="grid max-h-36 grid-cols-2 gap-1.5 overflow-y-auto">
                {products.slice(0, 30).map((p) => {
                  const selected = giftConfig.giftOptions.some((o) => o.productId === p.id);
                  return (
                    <ThemedCheckbox
                      key={`gift-${p.id}`}
                      size="sm"
                      label={`${p.name} (${p.price} ₽)`}
                      checked={selected}
                      onChange={(checked) => {
                        const nextOpts = checked
                          ? [...giftConfig.giftOptions, { productId: p.id, label: p.name }]
                          : giftConfig.giftOptions.filter((o) => o.productId !== p.id);
                        setDraftPromo((prev) => ({
                          ...prev,
                          giftProductId: nextOpts[0]?.productId,
                          giftConfig: { ...giftConfig, giftOptions: nextOpts },
                        }));
                      }}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Section 4B: N+M Configurator (ARC-098) */}
        {draftPromo.mechanic === 'n_plus_one' && (
          <div className="space-y-3 rounded-xl p-3.5" style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}>
            <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Механика N+M (независимые buy-группа и reward-группа)
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Купить (N)
                </label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={buyGetConfig.buyQty}
                  onChange={(e) =>
                    setDraftPromo((prev) => ({
                      ...prev,
                      buyGetConfig: { ...buyGetConfig, buyQty: Math.max(1, Number(e.target.value) || 1) },
                    }))
                  }
                  className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Награда (M)
                </label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={buyGetConfig.getQty}
                  onChange={(e) =>
                    setDraftPromo((prev) => ({
                      ...prev,
                      buyGetConfig: { ...buyGetConfig, getQty: Math.max(1, Number(e.target.value) || 1) },
                    }))
                  }
                  className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <ThemedSelect
                label="Тип скидки награды"
                size="xs"
                value={buyGetConfig.rewardDiscountType}
                onChange={(v) =>
                  v &&
                  setDraftPromo((prev) => ({
                    ...prev,
                    buyGetConfig: {
                      ...buyGetConfig,
                      rewardDiscountType: v as PromotionBuyGetConfig['rewardDiscountType'],
                    },
                  }))
                }
                data={[
                  { value: 'free', label: 'Бесплатно (100%)' },
                  { value: 'percent', label: 'Скидка %' },
                  { value: 'fixed', label: 'Фикс. скидка ₽' },
                ]}
                allowDeselect={false}
              />
              <div>
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Макс. повторов
                </label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={buyGetConfig.maxRepeats ?? ''}
                  placeholder="∞"
                  onChange={(e) =>
                    setDraftPromo((prev) => ({
                      ...prev,
                      buyGetConfig: {
                        ...buyGetConfig,
                        maxRepeats: e.target.value ? Math.max(1, Number(e.target.value)) : undefined,
                      },
                    }))
                  }
                  className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <ThemedSelect
                label="Целевая позиция награды"
                size="xs"
                value={buyGetConfig.targetStrategy}
                onChange={(v) =>
                  v &&
                  setDraftPromo((prev) => ({
                    ...prev,
                    buyGetConfig: {
                      ...buyGetConfig,
                      targetStrategy: v as PromotionBuyGetConfig['targetStrategy'],
                    },
                  }))
                }
                data={[
                  { value: 'cheapest', label: 'Самая дешёвая из подходящих' },
                  { value: 'most_expensive', label: 'Самая дорогая из подходящих' },
                  { value: 'matching', label: 'Любая из reward-группы' },
                ]}
                allowDeselect={false}
              />
              {buyGetConfig.rewardDiscountType !== 'free' && (
                <div>
                  <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Размер скидки на награду ({buyGetConfig.rewardDiscountType === 'percent' ? '%' : '₽'})
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={buyGetConfig.rewardDiscountValue}
                    onChange={(e) =>
                      setDraftPromo((prev) => ({
                        ...prev,
                        buyGetConfig: {
                          ...buyGetConfig,
                          rewardDiscountValue: Math.max(0, Number(e.target.value) || 0),
                        },
                      }))
                    }
                    className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-surface)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {/* Section 5: Schedule, Limits, Branches & RFM */}
        <div className="space-y-3 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
          <div className="font-semibold" style={{ color: 'var(--restavo-muted)' }}>
            4. Расписание, лимиты, филиалы и сегменты
          </div>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((d) => {
              const active = (draftPromo.daysOfWeek ?? []).includes(d.id);
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    const next = active
                      ? (draftPromo.daysOfWeek ?? []).filter((x) => x !== d.id)
                      : [...(draftPromo.daysOfWeek ?? []), d.id].sort((a, b) => a - b);
                    setDraftPromo({ ...draftPromo, daysOfWeek: next });
                  }}
                  className="h-8 rounded-lg px-2.5 text-xs font-semibold"
                  style={{
                    backgroundColor: active ? 'var(--restavo-accent)' : 'var(--restavo-section)',
                    color: active ? 'var(--restavo-accent-contrast)' : 'var(--restavo-muted)',
                    border: '1px solid var(--restavo-border)',
                  }}
                >
                  {d.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Время с
              </label>
              <TimeWheelInput
                aria-label="Время с"
                clearable
                placeholder="Любое"
                value={draftPromo.timeFrom ?? ''}
                onChange={(val) => setDraftPromo({ ...draftPromo, timeFrom: val })}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Время до
              </label>
              <TimeWheelInput
                aria-label="Время до"
                clearable
                placeholder="Любое"
                value={draftPromo.timeTo ?? ''}
                onChange={(val) => setDraftPromo({ ...draftPromo, timeTo: val })}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Общий лимит
              </label>
              <input
                type="number"
                min={1}
                placeholder="∞"
                value={draftPromo.usageLimitTotal ?? ''}
                onChange={(e) =>
                  setDraftPromo({
                    ...draftPromo,
                    usageLimitTotal: e.target.value ? Number(e.target.value) : undefined,
                  })
                }
                className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Лимит на гостя
              </label>
              <input
                type="number"
                min={1}
                placeholder="∞"
                value={draftPromo.usageLimitPerCustomer ?? ''}
                onChange={(e) =>
                  setDraftPromo({
                    ...draftPromo,
                    usageLimitPerCustomer: e.target.value ? Number(e.target.value) : undefined,
                  })
                }
                className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {branches.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Филиалы (пусто = все)
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {branches.map((b) => (
                    <ThemedCheckbox
                      key={b.id}
                      size="sm"
                      label={b.name}
                      checked={(draftPromo.branchIds ?? []).includes(b.id)}
                      onChange={(checked) =>
                        setDraftPromo({
                          ...draftPromo,
                          branchIds: toggleIdInArray(draftPromo.branchIds, b.id, checked),
                        })
                      }
                    />
                  ))}
                </div>
              </div>
            )}
            <div className="space-y-1.5">
              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                RFM-сегменты (пусто = все)
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {RFM_SEGMENTS.map((seg) => (
                  <ThemedCheckbox
                    key={seg.id}
                    size="sm"
                    label={seg.label}
                    checked={(draftPromo.rfmSegments ?? []).includes(seg.id)}
                    onChange={(checked) =>
                      setDraftPromo({
                        ...draftPromo,
                        rfmSegments: toggleIdInArray(
                          draftPromo.rfmSegments,
                          seg.id,
                          checked,
                        ) as RfmSegment[],
                      })
                    }
                  />
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Section 6: Stacking, Discount Base & Priority */}
        <div className="space-y-2 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
          <div className="font-semibold" style={{ color: 'var(--restavo-muted)' }}>
            5. Совместимость, база расчёта и приоритет
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <ThemedSelect
              label="Правило суммирования"
              size="xs"
              value={draftPromo.stacking ?? 'best_for_guest'}
              onChange={(v) => v && setDraftPromo({ ...draftPromo, stacking: v as PromotionStacking })}
              data={[
                { value: 'best_for_guest', label: 'Лучшая для гостя' },
                { value: 'stackable', label: `Суммируется (до ${maxDiscountCapPercent}%)` },
                { value: 'exclusive', label: 'Не суммируется' },
              ]}
              allowDeselect={false}
            />
            <ThemedSelect
              label="База расчёта скидки"
              size="xs"
              value={draftPromo.discountBase ?? 'original'}
              onChange={(v) => v && setDraftPromo({ ...draftPromo, discountBase: v as PromotionDiscountBase })}
              data={[
                { value: 'original', label: 'От исходной цены' },
                { value: 'after_previous', label: 'После предыдущих скидок' },
              ]}
              allowDeselect={false}
            />
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Приоритет (1..999)
              </label>
              <input
                type="number"
                min={1}
                max={999}
                value={draftPromo.priority ?? 50}
                onChange={(e) => setDraftPromo({ ...draftPromo, priority: Number(e.target.value) || 50 })}
                className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-3" style={{ borderTop: '1px solid var(--restavo-border)' }}>
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-xl px-4 text-xs font-semibold"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-text)',
            }}
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void onSave()}
            className="h-10 rounded-xl px-5 text-xs font-semibold disabled:opacity-50"
            style={{
              backgroundColor: 'var(--restavo-accent)',
              color: 'var(--restavo-accent-contrast)',
            }}
          >
            {saving ? 'Сохраняем…' : editingPromoId ? 'Сохранить изменения' : 'Опубликовать акцию'}
          </button>
        </div>
      </div>
    </Drawer>
  );
}
