import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Drawer, Switch } from '@mantine/core';
import {
  AddCircleIcon,
  CheckCircleIcon,
  DangerTriangleIcon,
  HistoryIcon,
  RefreshCircleIcon,
  SendSquareIcon,
  TrashBinTrashIcon,
  Tuning2Icon,
} from '../icons/SolarIcons';
import { usePlatform } from '../../context/PlatformContext';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import { DEFAULT_PROMOS_PAGE_CONFIG } from '../../data/seedData';
import type { PromosPageConfig } from '../../types/domain';
import type {
  BonusLotRecord,
  BonusTransaction,
  CampaignAudiencePreview,
  CampaignDeliveryRecord,
  ComboSetRecord,
  Customer,
  GuestOrderSummary,
  LoyaltyTierOverrideRecord,
  MarketingCampaign,
  MarketingCampaignChannel,
  MarketingCampaignStatus,
  PromotionCompatibilityMatrixConfig,
  PromotionRedemptionRecord,
  PromotionRule,
  PromotionWithStats,
  RfmSegment,
} from '../../types/domain';
import { describePromotionRule } from '../../utils/commerceEngine';
import { DEFAULT_PROMOTION_COMPATIBILITY_MATRIX } from '../../utils/promotionAstEngine';
import { ThemedSelect } from '../ui/ThemedSelect';
import { apiV1 } from '../../api/client';
import { LoyaltyHubSection } from './LoyaltyHubSection';
import { PromotionAstBuilderDrawer } from '../marketing/PromotionAstBuilderDrawer';
import { PromotionCompatibilityTab } from '../marketing/PromotionCompatibilityTab';
import { ComboManagerTab } from '../marketing/ComboManagerTab';
import { PromotionSimulatorPanel } from '../marketing/PromotionSimulatorPanel';
import { PromoCodesManagerTab } from '../marketing/PromoCodesManagerTab';
import { AutomationsManagerTab } from '../marketing/AutomationsManagerTab';
import { ChannelsSettingsTab } from '../marketing/ChannelsSettingsTab';
import { CustomerCrmEditPanel } from '../marketing/CustomerCrmEditPanel';

const RFM_LABELS: Record<RfmSegment, { label: string; color: string }> = {
  vip: { label: 'VIP', color: '#4F46E5' },
  loyal: { label: 'Постоянные', color: '#059669' },
  active: { label: 'Активные', color: '#2563EB' },
  new: { label: 'Новые', color: '#0284C7' },
  cooling: { label: 'Остывающие', color: '#D97706' },
  sleeping: { label: 'Спящие', color: '#EA580C' },
  lost: { label: 'Потерянные', color: '#DC2626' },
  birthday_week: { label: 'Именинники недели', color: '#9333EA' },
};

const CHANNEL_LABELS: Record<MarketingCampaignChannel, string> = {
  telegram_bot: 'Telegram-бот',
  telegram_mini_app: 'Telegram Mini App',
  sms_ru: 'SMS-рассылка (SMS.ru)',
  email_smtp: 'Email (SMTP)',
  web_push: 'Web Push (VAPID)',
  cabinet_inbox: 'Кабинет гостя (Inbox)',
};

const CAMPAIGN_STATUS_META: Record<MarketingCampaignStatus, { label: string; color: string }> = {
  draft: { label: 'Черновик', color: 'var(--restavo-muted)' },
  queued: { label: 'В очереди', color: '#2563EB' },
  sent: { label: 'Отправлена', color: '#059669' },
  partial: { label: 'Частично', color: '#D97706' },
  failed: { label: 'Ошибка / не отправлена', color: '#DC2626' },
};

const REDEMPTION_STATUS_META: Record<PromotionRedemptionRecord['status'], { label: string; color: string }> = {
  held: { label: 'В резерве', color: '#D97706' },
  redeemed: { label: 'Применён', color: '#059669' },
  released: { label: 'Освобождён (отмена)', color: 'var(--restavo-muted)' },
};

const DELIVERY_STATUS_META: Record<CampaignDeliveryRecord['status'], { label: string; color: string }> = {
  queued: { label: 'В очереди', color: '#2563EB' },
  sent: { label: 'Отправлено', color: '#059669' },
  delivered: { label: 'Доставлено', color: '#059669' },
  failed: { label: 'Ошибка', color: '#DC2626' },
  skipped: { label: 'Пропущено', color: '#D97706' },
  skipped_unsubscribed: { label: 'Отписка (opt-out)', color: '#D97706' },
  skipped_quiet_hours: { label: 'Тихие часы', color: '#6366F1' },
  skipped_freq_cap: { label: 'Лимит частоты', color: '#EA580C' },
};

function createEmptyPromoDraft(): Partial<PromotionRule> {
  return {
    title: '',
    mechanic: 'percent_discount',
    active: true,
    value: 15,
    fulfillment: 'all',
    branchIds: [],
    categoryIds: [],
    minSubtotal: 800,
    rfmSegments: [],
    daysOfWeek: [],
    timeFrom: '',
    timeTo: '',
    startsAt: '',
    endsAt: '',
    code: '',
    stacking: 'best_for_guest',
    priority: 50,
    usageLimitTotal: undefined,
    usageLimitPerCustomer: undefined,
  };
}

export function MarketingView() {
  const {
    promotions,
    setPromotions,
    bonusProgram,
    rfmThresholds,
    customers,
    campaigns,
    setCampaigns,
    brandSettings,
    setBrandSettings,
    storefrontConfig,
    setStorefrontConfig,
    branches,
    categories,
    products,
    adjustCustomerBonus,
    fetchCustomerLedger,
    refreshAdminWorkspace,
    notifySuccess,
    notifyInfo,
  } = usePlatform();

  const [activeTab, setActiveTab] = usePersistedTab<
    'promos' | 'codes' | 'bonus' | 'rfm' | 'campaigns' | 'automations' | 'channels'
  >({
    storageKey: 'marketing_tab',
    queryParam: 'tab',
    defaultValue: 'promos',
    allowedValues: ['promos', 'codes', 'bonus', 'rfm', 'campaigns', 'automations', 'channels'],
  });
  const [promosSubTab, setPromosSubTab] = usePersistedTab<'rules' | 'matrix' | 'combos' | 'page_config'>({
    storageKey: 'marketing_promos_sub',
    queryParam: 'sub',
    defaultValue: 'rules',
    allowedValues: ['rules', 'matrix', 'combos', 'page_config'],
  });

  const [promosPageDraft, setPromosPageDraft] = useState<PromosPageConfig>(
    () => storefrontConfig.promosPageConfig ?? DEFAULT_PROMOS_PAGE_CONFIG,
  );
  useEffect(() => {
    setPromosPageDraft(storefrontConfig.promosPageConfig ?? DEFAULT_PROMOS_PAGE_CONFIG);
  }, [storefrontConfig.promosPageConfig]);
  const isPromosPageDirty = useMemo(
    () =>
      JSON.stringify(promosPageDraft) !==
      JSON.stringify(storefrontConfig.promosPageConfig ?? DEFAULT_PROMOS_PAGE_CONFIG),
    [promosPageDraft, storefrontConfig.promosPageConfig],
  );
  useUnsavedChanges('marketing_promos_page_cfg', isPromosPageDirty, 'Настройки страницы акций (/aktsii)');

  // ---------------- TAB 1: SERVER-AUTHORITATIVE PROMOTIONS, MATRIX & COMBOS ----------------
  const [livePromotions, setLivePromotions] = useState<PromotionWithStats[] | null>(null);
  const [promosLoading, setPromosLoading] = useState(false);
  const [redemptions, setRedemptions] = useState<PromotionRedemptionRecord[]>([]);
  const [redemptionsLoading, setRedemptionsLoading] = useState(false);
  const [compatMatrix, setCompatMatrix] = useState<PromotionCompatibilityMatrixConfig>(
    DEFAULT_PROMOTION_COMPATIBILITY_MATRIX,
  );
  const [combos, setCombos] = useState<ComboSetRecord[]>([]);

  const [wizardOpen, setWizardOpen] = useState(false);
  const [editingPromoId, setEditingPromoId] = useState<string | null>(null);
  const [draftPromo, setDraftPromo] = useState<Partial<PromotionRule>>(createEmptyPromoDraft);
  const [promoSaving, setPromoSaving] = useState(false);
  const initialPromoSnapshotRef = React.useRef<string>('');
  const prevWizardOpenRef = React.useRef<boolean>(false);
  if (wizardOpen && !prevWizardOpenRef.current) {
    prevWizardOpenRef.current = true;
    initialPromoSnapshotRef.current = JSON.stringify(draftPromo);
  } else if (!wizardOpen && prevWizardOpenRef.current) {
    prevWizardOpenRef.current = false;
    initialPromoSnapshotRef.current = '';
  }
  const isPromoWizardDirty = Boolean(
    wizardOpen && initialPromoSnapshotRef.current && JSON.stringify(draftPromo) !== initialPromoSnapshotRef.current,
  );
  useUnsavedChanges('marketing_promo_wizard', isPromoWizardDirty, 'Мастер создания/редактирования акции');

  // ---------------- TAB 3: CUSTOMERS & RFM ----------------
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [customerLedger, setCustomerLedger] = useState<{
    loading: boolean;
    transactions: BonusTransaction[];
    orders: GuestOrderSummary[];
    lots: BonusLotRecord[];
    tierOverrides: LoyaltyTierOverrideRecord[];
  }>({ loading: false, transactions: [], orders: [], lots: [], tierOverrides: [] });
  const [bonusAdjustDelta, setBonusAdjustDelta] = useState(200);
  const [bonusAdjustReason, setBonusAdjustReason] = useState('Компенсация за задержку курьера');
  const [overrideTierName, setOverrideTierName] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideDays, setOverrideDays] = useState('');
  const [overrideBusy, setOverrideBusy] = useState(false);
  const [rfmFilter, setRfmFilter] = useState<string>('all');
  const [customerSearch, setCustomerSearch] = useState('');
  const [draftThresholds, setDraftThresholds] = useState(rfmThresholds);
  const [rfmLastRecalculatedAt, setRfmLastRecalculatedAt] = useState<string | undefined>(undefined);
  const [rfmRecalcBusy, setRfmRecalcBusy] = useState(false);

  // ---------------- TAB 4: HONEST CAMPAIGNS ----------------
  const [liveCampaigns, setLiveCampaigns] = useState<MarketingCampaign[] | null>(null);
  const [campName, setCampName] = useState('Возврат остывающих гостей');
  const [campSegment, setCampSegment] = useState<RfmSegment>('cooling');
  const [campChannel, setCampChannel] = useState<MarketingCampaignChannel>('cabinet_inbox');
  const [campFallbackChannel, setCampFallbackChannel] = useState<string>('');
  const [campSubject, setCampSubject] = useState('');
  const [campMessage, setCampMessage] = useState(
    'Давно не виделись! Специальное предложение ждёт вас в меню — оформите заказ сегодня.',
  );
  const [campCode, setCampCode] = useState('');
  const [campUtmCampaign, setCampUtmCampaign] = useState('');
  const [campBudgetRub, setCampBudgetRub] = useState<number>(0);
  const [campAttributionDays, setCampAttributionDays] = useState<number>(14);
  const [campBonusAmount, setCampBonusAmount] = useState<number>(0);
  const [campBonusDays, setCampBonusDays] = useState<number>(7);
  const [campPreview, setCampPreview] = useState<CampaignAudiencePreview | null>(null);
  const [campPreviewBusy, setCampPreviewBusy] = useState(false);
  const [campLaunchBusy, setCampLaunchBusy] = useState(false);
  const [campReconcileBusy, setCampReconcileBusy] = useState(false);

  const [deliveryDrawerCampaign, setDeliveryDrawerCampaign] = useState<MarketingCampaign | null>(null);
  const [campaignDeliveries, setCampaignDeliveries] = useState<CampaignDeliveryRecord[]>([]);
  const [deliveriesLoading, setDeliveriesLoading] = useState(false);

  useEffect(() => {
    setDraftThresholds(rfmThresholds);
  }, [rfmThresholds]);

  const displayedPromotions: PromotionWithStats[] = useMemo(() => {
    if (livePromotions) return livePromotions;
    return promotions.map((p) => ({
      ...p,
      liveRedemptionsCount: p.usageCount,
      liveReleasedCount: 0,
      liveDiscountTotal: 0,
      liveRevenueAttributed: p.revenueAttributed,
      remainingTotalUses:
        typeof p.usageLimitTotal === 'number' && p.usageLimitTotal > 0
          ? Math.max(0, p.usageLimitTotal - p.usageCount)
          : null,
      isWithinSchedule: true,
    }));
  }, [livePromotions, promotions]);

  const displayedCampaigns = useMemo(
    () => liveCampaigns ?? campaigns,
    [liveCampaigns, campaigns],
  );

  const selectedCustomer: Customer | null = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) ?? null,
    [customers, selectedCustomerId],
  );

  const rfmCounts = useMemo(() => {
    return customers.reduce<Record<string, number>>((acc, c) => {
      acc[c.segment] = (acc[c.segment] ?? 0) + 1;
      return acc;
    }, {});
  }, [customers]);

  const loadPromotionsData = useCallback(async () => {
    setPromosLoading(true);
    setRedemptionsLoading(true);
    try {
      const [promosRes, redempRes, matrixRes, combosRes] = await Promise.all([
        apiV1.listPromotions(),
        apiV1.listPromotionRedemptions({ limit: 50 }),
        apiV1.getPromotionCompatibilityMatrix().catch(() => ({ matrix: DEFAULT_PROMOTION_COMPATIBILITY_MATRIX })),
        apiV1.listCombos().catch(() => ({ combos: [] })),
      ]);
      setLivePromotions(promosRes.promotions);
      setRedemptions(redempRes.redemptions);
      setCompatMatrix(matrixRes.matrix);
      setCombos(combosRes.combos);
    } catch {
      // Fallback to context data if needed
    } finally {
      setPromosLoading(false);
      setRedemptionsLoading(false);
    }
  }, []);

  const loadRfmData = useCallback(async () => {
    try {
      const summary = await apiV1.getRfmSummary();
      setRfmLastRecalculatedAt(summary.lastRecalculatedAt);
      setDraftThresholds(summary.thresholds);
    } catch {
      // keep local thresholds
    }
  }, []);

  const loadCampaignsData = useCallback(async () => {
    try {
      const res = await apiV1.listCampaigns();
      setLiveCampaigns(res.campaigns);
    } catch {
      // fallback to context campaigns
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'promos' || activeTab === 'codes') void loadPromotionsData();
    if (activeTab === 'rfm') void loadRfmData();
    if (activeTab === 'campaigns') void loadCampaignsData();
  }, [activeTab, loadPromotionsData, loadRfmData, loadCampaignsData]);

  // ---------------- PROMOTION HANDLERS ----------------

  const openCreatePromoWizard = () => {
    setEditingPromoId(null);
    setDraftPromo(createEmptyPromoDraft());
    setWizardOpen(true);
  };

  const openEditPromoWizard = (promo: PromotionWithStats) => {
    setEditingPromoId(promo.id);
    setDraftPromo({
      ...promo,
      startsAt: promo.startsAt ?? '',
      endsAt: promo.endsAt ?? '',
      timeFrom: promo.timeFrom ?? '',
      timeTo: promo.timeTo ?? '',
      code: promo.code ?? '',
    });
    setWizardOpen(true);
  };

  const handleSavePromo = async () => {
    if (!draftPromo.title?.trim()) {
      notifyInfo('Укажите название акции', 'Название должно содержать не менее 2 символов.');
      return;
    }
    setPromoSaving(true);
    try {
      const payload = {
        title: draftPromo.title.trim(),
        description: draftPromo.description?.trim() || undefined,
        mechanic: draftPromo.mechanic ?? 'percent_discount',
        active: draftPromo.active ?? true,
        status: draftPromo.status ?? (draftPromo.active === false ? 'paused' : 'active'),
        visibility: draftPromo.visibility ?? 'public',
        value: Number(draftPromo.value) || 0,
        giftProductId: draftPromo.giftProductId?.trim() || undefined,
        code: draftPromo.code?.trim() ? draftPromo.code.trim().toUpperCase() : undefined,
        fulfillment: draftPromo.fulfillment ?? 'all',
        branchIds: draftPromo.branchIds ?? [],
        categoryIds: draftPromo.categoryIds ?? [],
        minSubtotal: Math.max(0, Number(draftPromo.minSubtotal) || 0),
        rfmSegments: draftPromo.rfmSegments ?? [],
        daysOfWeek: draftPromo.daysOfWeek ?? [],
        timeFrom: draftPromo.timeFrom?.trim() || '',
        timeTo: draftPromo.timeTo?.trim() || '',
        startsAt: draftPromo.startsAt?.trim() || '',
        endsAt: draftPromo.endsAt?.trim() || '',
        stacking: draftPromo.stacking ?? 'best_for_guest',
        compatibilityGroup: draftPromo.compatibilityGroup || undefined,
        discountBase: draftPromo.discountBase || undefined,
        conditionAst: draftPromo.conditionAst || undefined,
        scope: draftPromo.scope || undefined,
        giftConfig:
          draftPromo.mechanic === 'gift_from_amount' && draftPromo.giftConfig?.giftOptions?.length
            ? draftPromo.giftConfig
            : undefined,
        buyGetConfig: draftPromo.mechanic === 'n_plus_one' ? draftPromo.buyGetConfig : undefined,
        priority: Math.max(1, Math.min(999, Number(draftPromo.priority) || 50)),
        usageLimitTotal:
          draftPromo.usageLimitTotal && Number(draftPromo.usageLimitTotal) > 0
            ? Math.round(Number(draftPromo.usageLimitTotal))
            : null,
        usageLimitPerCustomer:
          draftPromo.usageLimitPerCustomer && Number(draftPromo.usageLimitPerCustomer) > 0
            ? Math.round(Number(draftPromo.usageLimitPerCustomer))
            : null,
      };

      const res = editingPromoId
        ? await apiV1.updatePromotion(editingPromoId, payload)
        : await apiV1.createPromotion({
            ...payload,
            usageLimitTotal: payload.usageLimitTotal ?? undefined,
            usageLimitPerCustomer: payload.usageLimitPerCustomer ?? undefined,
          });

      setLivePromotions((prev) => {
        const list = prev ?? displayedPromotions;
        return editingPromoId
          ? list.map((p) => (p.id === res.promotion.id ? res.promotion : p))
          : [res.promotion, ...list];
      });
      setPromotions((prev) =>
        editingPromoId
          ? prev.map((p) => (p.id === res.promotion.id ? res.promotion : p))
          : [res.promotion, ...prev],
      );
      setWizardOpen(false);
      notifySuccess(
        editingPromoId ? 'Акция обновлена' : 'Акция опубликована',
        describePromotionRule(res.promotion),
      );
    } catch (err) {
      notifyInfo(
        'Не удалось сохранить акцию',
        err instanceof Error ? err.message : 'Проверьте заполненные поля.',
      );
    } finally {
      setPromoSaving(false);
    }
  };

  const handleTogglePromoActive = async (promo: PromotionWithStats) => {
    try {
      const res = await apiV1.updatePromotion(promo.id, { active: !promo.active });
      setLivePromotions((prev) =>
        (prev ?? displayedPromotions).map((p) => (p.id === promo.id ? res.promotion : p)),
      );
      setPromotions((prev) => prev.map((p) => (p.id === promo.id ? res.promotion : p)));
      notifySuccess(
        res.promotion.active ? 'Акция включена' : 'Акция приостановлена',
        res.promotion.title,
      );
    } catch (err) {
      notifyInfo('Ошибка переключения акции', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDeletePromo = async (promo: PromotionWithStats) => {
    try {
      await apiV1.deletePromotion(promo.id);
      setLivePromotions((prev) => (prev ?? displayedPromotions).filter((p) => p.id !== promo.id));
      setPromotions((prev) => prev.filter((p) => p.id !== promo.id));
      notifyInfo('Акция удалена', promo.title);
    } catch (err) {
      notifyInfo('Не удалось удалить акцию', err instanceof Error ? err.message : undefined);
    }
  };

  // ---------------- RFM HANDLERS ----------------

  const handleRecalculateRfm = async () => {
    setRfmRecalcBusy(true);
    try {
      const { result } = await apiV1.recalculateRfm(draftThresholds);
      setDraftThresholds(result.thresholds);
      setRfmLastRecalculatedAt(result.recalculatedAt);
      await refreshAdminWorkspace();
      notifySuccess(
        'RFM-матрица пересчитана на сервере',
        `Проверено гостей: ${result.scannedCount}, изменили сегмент: ${result.updatedCount}`,
      );
    } catch (err) {
      notifyInfo(
        'Не удалось пересчитать RFM-сегменты',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setRfmRecalcBusy(false);
    }
  };

  // ---------------- CAMPAIGN HANDLERS ----------------

  const handlePreviewCampaign = async () => {
    setCampPreviewBusy(true);
    try {
      const res = await apiV1.previewCampaign({
        targetSegment: campSegment,
        channel: campChannel,
        burningBonusAmount: Math.max(0, campBonusAmount),
      });
      setCampPreview(res.preview);
    } catch (err) {
      notifyInfo('Не удалось рассчитать аудиторию', err instanceof Error ? err.message : undefined);
    } finally {
      setCampPreviewBusy(false);
    }
  };

  const handleLaunchCampaign = async () => {
    if (!campName.trim() || !campMessage.trim()) {
      notifyInfo('Заполните поля кампании', 'Укажите название и текст сообщения.');
      return;
    }
    setCampLaunchBusy(true);
    try {
      const res = await apiV1.launchCampaign({
        name: campName.trim(),
        targetSegment: campSegment,
        channel: campChannel,
        fallbackChannel: campFallbackChannel
          ? (campFallbackChannel as MarketingCampaignChannel)
          : undefined,
        subject: campSubject.trim() || undefined,
        message: campMessage.trim(),
        promoCode: campCode.trim() ? campCode.trim().toUpperCase() : undefined,
        utmCampaign: campUtmCampaign.trim() || undefined,
        budgetRub: Math.max(0, campBudgetRub),
        attributionWindowDays: Math.max(1, Math.min(90, campAttributionDays)),
        burningBonusAmount: Math.max(0, campBonusAmount),
        burningBonusDays: Math.max(1, campBonusDays),
        strictProviderCheck: true,
      });
      setLiveCampaigns((prev) => [res.campaign, ...(prev ?? displayedCampaigns)]);
      setCampaigns((prev) => [res.campaign, ...prev]);
      setCampPreview(null);

      if (res.campaign.status === 'sent') {
        notifySuccess(
          'Кампания отправлена',
          `Доставлено: ${res.campaign.sentCount} из ${res.campaign.targetCount ?? res.campaign.sentCount}`,
        );
      } else if (res.campaign.status === 'partial') {
        notifyInfo(
          'Кампания выполнена частично',
          `Доставлено: ${res.campaign.sentCount}, ошибок: ${res.campaign.failedCount ?? 0}, пропущено: ${res.campaign.skippedCount ?? 0}`,
        );
      } else {
        notifyInfo(
          'Кампания не доставлена',
          res.campaign.lastError || 'Проверьте настройки канала связи и контакты гостей.',
        );
      }
    } catch (err) {
      notifyInfo('Ошибка запуска кампании', err instanceof Error ? err.message : undefined);
    } finally {
      setCampLaunchBusy(false);
    }
  };

  const handleReconcileAttribution = async () => {
    setCampReconcileBusy(true);
    try {
      const res = await apiV1.reconcileCampaignAttribution();
      setLiveCampaigns(res.report.updatedCampaigns);
      setCampaigns(res.report.updatedCampaigns);
      notifySuccess(
        'Атрибуция пересчитана по реальным заказам',
        `Обновлено кампаний: ${res.report.reconciledCampaigns}`,
      );
    } catch (err) {
      notifyInfo('Не удалось пересчитать атрибуцию', err instanceof Error ? err.message : undefined);
    } finally {
      setCampReconcileBusy(false);
    }
  };

  const openDeliveriesDrawer = async (camp: MarketingCampaign) => {
    setDeliveryDrawerCampaign(camp);
    setDeliveriesLoading(true);
    setCampaignDeliveries([]);
    try {
      const res = await apiV1.listCampaignDeliveries(camp.id, 200);
      setCampaignDeliveries(res.deliveries);
    } catch (err) {
      notifyInfo('Не удалось загрузить журнал доставок', err instanceof Error ? err.message : undefined);
    } finally {
      setDeliveriesLoading(false);
    }
  };

  // ---------------- CUSTOMER LEDGER ----------------

  useEffect(() => {
    if (!selectedCustomerId) {
      setCustomerLedger({ loading: false, transactions: [], orders: [], lots: [], tierOverrides: [] });
      return;
    }
    let cancelled = false;
    setCustomerLedger((prev) => ({ ...prev, loading: true }));
    fetchCustomerLedger(selectedCustomerId).then((res) => {
      if (cancelled) return;
      if (res) {
        setCustomerLedger({
          loading: false,
          transactions: res.transactions,
          orders: res.orders,
          lots: res.lots ?? [],
          tierOverrides: res.tierOverrides ?? [],
        });
      } else {
        setCustomerLedger({ loading: false, transactions: [], orders: [], lots: [], tierOverrides: [] });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedCustomerId, fetchCustomerLedger]);

  const applyManualBonus = async () => {
    if (!selectedCustomer || !bonusAdjustReason.trim() || bonusAdjustDelta === 0) return;
    const res = await adjustCustomerBonus(selectedCustomer.id, bonusAdjustDelta, bonusAdjustReason.trim());
    if (!res) return;
    setCustomerLedger((prev) => ({
      ...prev,
      transactions: [res.transaction, ...prev.transactions],
    }));
    notifySuccess(
      'Баланс бонусов обновлён',
      `${res.customer.name}: ${res.transaction.amount >= 0 ? '+' : ''}${res.transaction.amount} Б (баланс ${res.customer.bonusBalance} Б)`,
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Маркетинг, лояльность и RFM
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Серверный движок акций с лимитами и защитой маржи, бонусный ledger, RFM-сегменты и рассылки с реальной атрибуцией
          </p>
        </div>

        <div
          className="inline-flex flex-wrap gap-1 rounded-xl p-1"
          style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
        >
          {(
            [
              { id: 'promos', label: 'Акции и комбо' },
              { id: 'codes', label: 'Промокоды' },
              { id: 'bonus', label: 'Бонусы' },
              { id: 'rfm', label: 'Клиенты и RFM' },
              { id: 'campaigns', label: 'Кампании' },
              { id: 'automations', label: 'Автоматизации' },
              { id: 'channels', label: 'Каналы' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
              style={{
                backgroundColor: activeTab === t.id ? 'var(--restavo-surface)' : 'transparent',
                color: activeTab === t.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: SERVER-AUTHORITATIVE PROMOTIONS, COMPATIBILITY MATRIX & COMBOS */}
      {activeTab === 'promos' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              className="inline-flex flex-wrap gap-1 rounded-xl p-1"
              style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
            >
              {(
                [
                  { id: 'rules', label: `Правила и симулятор (${displayedPromotions.length})` },
                  { id: 'matrix', label: 'Матрица совместимости' },
                  { id: 'combos', label: `Комбо-наборы (${combos.length})` },
                  { id: 'page_config', label: 'Страница /aktsii' },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setPromosSubTab(st.id)}
                  className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
                  style={{
                    backgroundColor: promosSubTab === st.id ? 'var(--restavo-surface)' : 'transparent',
                    color: promosSubTab === st.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                  }}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          {promosSubTab === 'page_config' && (
            <section className="restavo-surface max-w-3xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Тексты и блоки страницы акций (/aktsii)
                  </h3>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--restavo-muted)' }}>
                    Управляет заголовками и отображаемыми блоками на витринной странице акций
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!isPromosPageDirty}
                  onClick={() => {
                    setStorefrontConfig((prev) => ({ ...prev, promosPageConfig: promosPageDraft }));
                    notifySuccess('Настройки страницы акций сохранены', 'Изменения применены на /aktsii');
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-45"
                  style={{
                    backgroundColor: 'var(--restavo-accent)',
                    color: 'var(--restavo-accent-contrast)',
                  }}
                >
                  <CheckCircleIcon size={14} />
                  Сохранить
                </button>
              </div>

              <div className="space-y-3">
                <div>
                  <label htmlFor="mk-promo-title" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Заголовок страницы акций
                  </label>
                  <input
                    id="mk-promo-title"
                    type="text"
                    value={promosPageDraft.title}
                    onChange={(e) => setPromosPageDraft((prev) => ({ ...prev, title: e.target.value }))}
                    className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>

                <div>
                  <label htmlFor="mk-promo-sub" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Подзаголовок
                  </label>
                  <input
                    id="mk-promo-sub"
                    type="text"
                    value={promosPageDraft.subtitle}
                    onChange={(e) => setPromosPageDraft((prev) => ({ ...prev, subtitle: e.target.value }))}
                    className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
                  {(
                    [
                      { key: 'showAutoDiscounts', label: 'Автоскидки' },
                      { key: 'showPromoCodes', label: 'Промокоды' },
                      { key: 'showGiftBlocks', label: 'Подарки от суммы' },
                      { key: 'oneClickApply', label: 'Кнопка в корзину / применить' },
                    ] as const
                  ).map((toggle) => (
                    <div
                      key={toggle.key}
                      className="flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                      }}
                    >
                      <span className="text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                        {toggle.label}
                      </span>
                      <Switch
                        checked={Boolean(promosPageDraft[toggle.key])}
                        onChange={(e) => {
                          const checked = e.currentTarget.checked;
                          setPromosPageDraft((prev) => ({ ...prev, [toggle.key]: checked }));
                        }}
                      />
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {promosSubTab === 'matrix' && (
            <PromotionCompatibilityTab
              matrix={compatMatrix}
              setMatrix={setCompatMatrix}
              notifySuccess={(msg) => notifySuccess(msg)}
              notifyInfo={(msg) => notifyInfo(msg)}
            />
          )}

          {promosSubTab === 'combos' && (
            <ComboManagerTab
              combos={combos}
              onRefreshCombos={loadPromotionsData}
              categories={categories}
              products={products}
              notifySuccess={(msg) => notifySuccess(msg)}
              notifyInfo={(msg) => notifyInfo(msg)}
            />
          )}

          {promosSubTab === 'rules' && (
            <>
          <div className="restavo-surface flex flex-wrap items-center justify-between gap-4 p-4">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Глобальная защита маржи (потолок скидки в чеке):
              </span>
              <input
                type="number"
                min={5}
                max={80}
                value={brandSettings.maxDiscountCapPercent}
                onChange={(e) =>
                  setBrandSettings((prev) => ({
                    ...prev,
                    maxDiscountCapPercent: Math.max(5, Math.min(80, Number(e.target.value))),
                  }))
                }
                aria-label="Максимальный процент скидки в чеке"
                className="font-mono-tabular h-8 w-16 rounded-lg px-2 text-xs font-semibold outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
              <span style={{ color: 'var(--restavo-muted)' }}>% от суммы заказа</span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void loadPromotionsData()}
                disabled={promosLoading}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                <RefreshCircleIcon size={15} />
                <span>Обновить</span>
              </button>
              <button
                type="button"
                onClick={openCreatePromoWizard}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold whitespace-nowrap"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                <AddCircleIcon size={16} />
                <span>Создать акцию</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Active & Scheduled Promotions List */}
            <div className="space-y-4 lg:col-span-8">
              <div className="restavo-surface divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                {displayedPromotions.length === 0 ? (
                  <div className="p-6 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Акций пока нет. Нажмите «Создать акцию», чтобы добавить первое правило.
                  </div>
                ) : (
                  displayedPromotions.map((promo) => (
                    <div key={promo.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                            {promo.title}
                          </span>
                          {promo.code && (
                            <span
                              className="font-mono-tabular rounded-md px-1.5 py-0.5 text-[11px] font-semibold"
                              style={{
                                backgroundColor: 'var(--restavo-accent-soft)',
                                color: 'var(--restavo-accent)',
                              }}
                            >
                              {promo.code}
                            </span>
                          )}
                          {!promo.isWithinSchedule && (
                            <span className="text-[11px] font-semibold text-amber-600">
                              · Вне окна дат
                            </span>
                          )}
                        </div>
                        <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                          {describePromotionRule(promo)}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          <span>
                            Совместимость:{' '}
                            {promo.stacking === 'exclusive'
                              ? 'Не суммируется'
                              : promo.stacking === 'stackable'
                                ? 'Суммируется'
                                : 'Лучшая для гостя'}
                          </span>
                          <span>
                            Применений:{' '}
                            <strong className="font-mono-tabular" style={{ color: 'var(--restavo-text)' }}>
                              {promo.liveRedemptionsCount}
                              {promo.usageLimitTotal ? ` / ${promo.usageLimitTotal}` : ''}
                            </strong>
                          </span>
                          {promo.usageLimitPerCustomer && (
                            <span>
                              На гостя:{' '}
                              <strong className="font-mono-tabular" style={{ color: 'var(--restavo-text)' }}>
                                до {promo.usageLimitPerCustomer}
                              </strong>
                            </span>
                          )}
                          <span>
                            Выручка:{' '}
                            <strong className="font-mono-tabular" style={{ color: 'var(--restavo-text)' }}>
                              {promo.liveRevenueAttributed.toLocaleString('ru-RU')} ₽
                            </strong>
                          </span>
                          {(promo.startsAt || promo.endsAt) && (
                            <span className="font-mono-tabular">
                              Окно: {promo.startsAt || '…'} → {promo.endsAt || '…'}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditPromoWizard(promo)}
                          aria-label={`Редактировать акцию ${promo.title}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg"
                          style={{
                            backgroundColor: 'var(--restavo-section)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        >
                          <Tuning2Icon size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeletePromo(promo)}
                          aria-label={`Удалить акцию ${promo.title}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-600"
                          style={{
                            backgroundColor: 'var(--restavo-section)',
                            border: '1px solid var(--restavo-border)',
                          }}
                        >
                          <TrashBinTrashIcon size={15} />
                        </button>
                        <Switch
                          size="sm"
                          color="indigo"
                          checked={promo.active}
                          onChange={() => void handleTogglePromoActive(promo)}
                          aria-label={`Переключить акцию ${promo.title}`}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Real Redemptions Audit Log */}
              <div className="restavo-surface space-y-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Журнал применений акций и промокодов
                    </h3>
                    <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      Фиксирует каждое срабатывание при подтверждении заказа и освобождение лимита при отмене.
                    </p>
                  </div>
                  <span className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    {redemptions.length} зап.
                  </span>
                </div>

                {redemptionsLoading ? (
                  <div className="p-4 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Загрузка журнала…
                  </div>
                ) : redemptions.length === 0 ? (
                  <div
                    className="rounded-xl p-4 text-center text-xs"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-muted)',
                    }}
                  >
                    Применений акций по реальным заказам пока не зафиксировано.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border" style={{ borderColor: 'var(--restavo-border)' }}>
                    <table className="w-full text-left text-xs">
                      <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                        <tr className="border-b text-[11px]" style={{ borderColor: 'var(--restavo-border)' }}>
                          <th className="px-3 py-2.5 font-medium">Время</th>
                          <th className="px-3 py-2.5 font-medium">Акция / Код</th>
                          <th className="px-3 py-2.5 font-medium">Заказ</th>
                          <th className="px-3 py-2.5 font-medium">Статус</th>
                          <th className="px-3 py-2.5 text-right font-medium">Скидка</th>
                          <th className="px-3 py-2.5 text-right font-medium">Чек</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                        {redemptions.map((rec) => {
                          const st = REDEMPTION_STATUS_META[rec.status];
                          return (
                            <tr key={rec.id}>
                              <td className="font-mono-tabular whitespace-nowrap px-3 py-2 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                                {rec.createdAt}
                              </td>
                              <td className="px-3 py-2">
                                <div className="font-medium" style={{ color: 'var(--restavo-heading)' }}>
                                  {rec.promotionTitle ?? rec.promotionId}
                                </div>
                                {rec.promoCode && (
                                  <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-accent)' }}>
                                    {rec.promoCode}
                                  </div>
                                )}
                              </td>
                              <td className="font-mono-tabular whitespace-nowrap px-3 py-2" style={{ color: 'var(--restavo-text)' }}>
                                {rec.orderNumber || '—'}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2 font-semibold" style={{ color: st.color }}>
                                {st.label}
                              </td>
                              <td className="font-mono-tabular whitespace-nowrap px-3 py-2 text-right font-semibold text-emerald-600">
                                −{rec.discountAmount.toLocaleString('ru-RU')} ₽
                              </td>
                              <td className="font-mono-tabular whitespace-nowrap px-3 py-2 text-right" style={{ color: 'var(--restavo-heading)' }}>
                                {rec.orderTotal.toLocaleString('ru-RU')} ₽
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* Server Promotion Simulator (Chapter 19 AST + Allocation + Gifts + Combos) */}
            <div className="lg:col-span-4">
              <PromotionSimulatorPanel
                branches={branches}
                products={products}
                maxDiscountCapPercent={brandSettings.maxDiscountCapPercent}
                notifyInfo={(msg) => notifyInfo(msg)}
              />
            </div>
          </div>
            </>
          )}
        </div>
      )}

      {/* TAB 1B: PROMO CODES MANAGER & PERSONAL OFFERS (CHAPTER 20) */}
      {activeTab === 'codes' && (
        <PromoCodesManagerTab
          promotions={displayedPromotions}
          notifySuccess={notifySuccess}
          notifyInfo={notifyInfo}
        />
      )}

      {/* TAB 2: BONUS PROGRAM & LOYALTY HUB (CHAPTER 11) */}
      {activeTab === 'bonus' && <LoyaltyHubSection />}

      {/* TAB 5: TRIGGER AUTOMATIONS (CHAPTER 20) */}
      {activeTab === 'automations' && (
        <AutomationsManagerTab notifySuccess={notifySuccess} notifyInfo={notifyInfo} />
      )}

      {/* TAB 6: CHANNELS, QUIET HOURS & FREQUENCY CAPS (CHAPTER 20) */}
      {activeTab === 'channels' && (
        <ChannelsSettingsTab notifySuccess={notifySuccess} notifyInfo={notifyInfo} />
      )}

      {/* TAB 3: CUSTOMERS & SERVER-SIDE RFM */}
      {activeTab === 'rfm' && (
        <div className="space-y-4">
          <div className="restavo-surface space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Настраиваемые пороги RFM-матрицы (серверный расчёт)
                </div>
                <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  {rfmLastRecalculatedAt
                    ? `Последний пересчёт на сервере: ${new Date(rfmLastRecalculatedAt).toLocaleString('ru-RU')}`
                    : 'Пороги используются и ручным пересчётом, и фоновым воркером crm.recalculate_rfm.'}
                </div>
              </div>
              <button
                type="button"
                disabled={rfmRecalcBusy}
                onClick={() => void handleRecalculateRfm()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold disabled:opacity-50"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                <RefreshCircleIcon size={14} />
                <span>{rfmRecalcBusy ? 'Пересчитываем…' : 'Пересчитать сегменты'}</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                { key: 'coolingDays', label: 'Остывающие (дн.)' },
                { key: 'sleepingDays', label: 'Спящие (дн.)' },
                { key: 'lostDays', label: 'Потерянные (дн.)' },
                { key: 'vipMinLtv', label: 'VIP порог LTV (₽)' },
                { key: 'loyalMinOrders', label: 'Постоянный (заказов)' },
              ].map((f) => (
                <div key={f.key}>
                  <label htmlFor={`rfm-${f.key}`} className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    {f.label}
                  </label>
                  <input
                    id={`rfm-${f.key}`}
                    type="number"
                    value={draftThresholds[f.key as keyof typeof draftThresholds]}
                    onChange={(e) =>
                      setDraftThresholds((prev) => ({ ...prev, [f.key]: Math.max(1, Number(e.target.value)) }))
                    }
                    className="font-mono-tabular h-8 w-full rounded-lg px-2 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Segment Filter Buttons */}
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setRfmFilter('all')}
              className="rounded-lg px-3 py-1.5 text-xs font-medium"
              style={{
                backgroundColor: rfmFilter === 'all' ? 'var(--restavo-accent)' : 'var(--restavo-surface)',
                color: rfmFilter === 'all' ? 'var(--restavo-accent-contrast)' : 'var(--restavo-text)',
                border: '1px solid var(--restavo-border)',
              }}
            >
              Все гости ({customers.length})
            </button>
            {Object.entries(RFM_LABELS).map(([key, meta]) => (
              <button
                key={key}
                type="button"
                onClick={() => setRfmFilter(key)}
                className="rounded-lg px-3 py-1.5 text-xs font-medium"
                style={{
                  backgroundColor: rfmFilter === key ? 'var(--restavo-accent)' : 'var(--restavo-surface)',
                  color: rfmFilter === key ? 'var(--restavo-accent-contrast)' : 'var(--restavo-text)',
                  border: '1px solid var(--restavo-border)',
                }}
              >
                {meta.label} ({rfmCounts[key] ?? 0})
              </button>
            ))}
          </div>

          {/* Customer Search */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              type="text"
              value={customerSearch}
              onChange={(e) => setCustomerSearch(e.target.value)}
              placeholder="Поиск гостя по имени, телефону, email или тегу…"
              aria-label="Поиск гостя"
              className="h-9 w-full max-w-md rounded-xl px-3 text-xs outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>

          {/* Customers List: Mobile Cards + Desktop Table */}
          <div className="restavo-surface overflow-hidden">
            <div className="divide-y md:hidden" style={{ borderColor: 'var(--restavo-border)' }}>
              {customers
                .filter((c) => {
                  if (rfmFilter !== 'all' && c.segment !== rfmFilter) return false;
                  const q = customerSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    c.name.toLowerCase().includes(q) ||
                    c.phone.toLowerCase().includes(q) ||
                    (c.email ?? '').toLowerCase().includes(q) ||
                    (c.tags ?? []).some((t) => t.toLowerCase().includes(q))
                  );
                })
                .map((c) => {
                  const seg = RFM_LABELS[c.segment];
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedCustomerId(c.id)}
                      className="flex w-full cursor-pointer flex-col gap-2 p-4 text-left"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {c.name}
                          {c.blacklisted ? ' · ЧС' : ''}
                        </span>
                        <span className="text-xs font-semibold" style={{ color: seg.color }}>
                          {seg.label}
                        </span>
                      </div>
                      <div className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-muted)' }}>
                        {c.phone} · заказов: {c.ordersCount}
                        {(c.tags ?? []).length > 0 ? ` · #${c.tags!.slice(0, 2).join(' #')}` : ''}
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          LTV: {c.totalSpent.toLocaleString('ru-RU')} ₽
                        </span>
                        <span className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-accent)' }}>
                          Бонусы: {c.bonusBalance} Б
                        </span>
                      </div>
                    </button>
                  );
                })}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-xs">
                <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                  <tr className="border-b" style={{ borderColor: 'var(--restavo-border)' }}>
                    <th className="px-4 py-3 font-medium">Гость</th>
                    <th className="px-4 py-3 font-medium">RFM-сегмент</th>
                    <th className="px-4 py-3 text-right font-medium">Заказов</th>
                    <th className="px-4 py-3 text-right font-medium">LTV</th>
                    <th className="px-4 py-3 text-right font-medium">Бонусы</th>
                    <th className="px-4 py-3 text-right font-medium">Давность</th>
                    <th className="px-4 py-3 text-right font-medium">Карточка</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                  {customers
                    .filter((c) => {
                      if (rfmFilter !== 'all' && c.segment !== rfmFilter) return false;
                      const q = customerSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        c.name.toLowerCase().includes(q) ||
                        c.phone.toLowerCase().includes(q) ||
                        (c.email ?? '').toLowerCase().includes(q) ||
                        (c.tags ?? []).some((t) => t.toLowerCase().includes(q))
                      );
                    })
                    .map((c) => {
                      const seg = RFM_LABELS[c.segment];
                      return (
                        <tr key={c.id}>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                              <span>{c.name}</span>
                              {c.blacklisted && (
                                <span className="text-[11px] font-semibold text-red-600">· Чёрный список</span>
                              )}
                            </div>
                            <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                              {c.phone}
                              {c.email ? ` · ${c.email}` : ''}
                              {' · '}
                              {c.telegramConnected ? 'Telegram' : 'Телефон'}
                              {(c.tags ?? []).length > 0 ? ` · #${c.tags!.slice(0, 3).join(' #')}` : ''}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-semibold" style={{ color: seg.color }}>
                            {seg.label}
                          </td>
                          <td className="font-mono-tabular px-4 py-3 text-right">{c.ordersCount}</td>
                          <td className="font-mono-tabular px-4 py-3 text-right font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                            {c.totalSpent.toLocaleString('ru-RU')} ₽
                          </td>
                          <td className="font-mono-tabular px-4 py-3 text-right font-semibold" style={{ color: 'var(--restavo-accent)' }}>
                            {c.bonusBalance} Б
                          </td>
                          <td className="font-mono-tabular px-4 py-3 text-right" style={{ color: 'var(--restavo-muted)' }}>
                            {c.daysSinceLastOrder === 0 ? 'Сегодня' : `${c.daysSinceLastOrder} дн.`}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => setSelectedCustomerId(c.id)}
                              className="cursor-pointer font-semibold focus-visible:outline-none focus-visible:ring-2"
                              style={{ color: 'var(--restavo-accent)' }}
                            >
                              Открыть
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: HONEST CAMPAIGNS WITH PREVIEW, DELIVERY LOG & REAL ATTRIBUTION */}
      {activeTab === 'campaigns' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="restavo-surface h-fit space-y-4 p-5 lg:col-span-5">
            <div>
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Новая рассылка по сегменту RFM
              </h3>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Сначала проверьте реальный охват сегмента и готовность канала связи, затем запустите отправку.
              </p>
            </div>

            <div>
              <label htmlFor="camp-name" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Название кампании
              </label>
              <input
                id="camp-name"
                type="text"
                value={campName}
                onChange={(e) => setCampName(e.target.value)}
                className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <ThemedSelect
                id="camp-seg"
                label="Целевой RFM-сегмент"
                size="xs"
                value={campSegment}
                onChange={(val) => {
                  if (val) {
                    setCampSegment(val as RfmSegment);
                    setCampPreview(null);
                  }
                }}
                data={Object.entries(RFM_LABELS).map(([k, m]) => ({
                  value: k,
                  label: `${m.label} (${rfmCounts[k] ?? 0})`,
                }))}
                allowDeselect={false}
              />
              <ThemedSelect
                id="camp-channel"
                label="Канал доставки"
                size="xs"
                value={campChannel}
                onChange={(val) => {
                  if (val) {
                    setCampChannel(val as MarketingCampaignChannel);
                    setCampPreview(null);
                  }
                }}
                data={Object.entries(CHANNEL_LABELS).map(([value, label]) => ({ value, label }))}
                allowDeselect={false}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <ThemedSelect
                id="camp-fallback"
                label="Резервный канал (Fallback)"
                size="xs"
                value={campFallbackChannel}
                onChange={(val) => setCampFallbackChannel(val ?? '')}
                data={[
                  { value: '', label: 'Без резервного канала' },
                  ...Object.entries(CHANNEL_LABELS).map(([value, label]) => ({ value, label })),
                ]}
                allowDeselect={false}
              />
              <div>
                <label htmlFor="camp-subject" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Заголовок / тема (Email, Push, Inbox)
                </label>
                <input
                  id="camp-subject"
                  type="text"
                  value={campSubject}
                  onChange={(e) => setCampSubject(e.target.value)}
                  placeholder="Персональное предложение"
                  className="h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="camp-code" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Промокод (опц.)
                </label>
                <input
                  id="camp-code"
                  type="text"
                  value={campCode}
                  onChange={(e) => setCampCode(e.target.value)}
                  placeholder="BACK200"
                  className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs uppercase outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div>
                <label htmlFor="camp-utm" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  UTM Campaign
                </label>
                <input
                  id="camp-utm"
                  type="text"
                  value={campUtmCampaign}
                  onChange={(e) => setCampUtmCampaign(e.target.value)}
                  placeholder="winback_q4"
                  className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div>
                <label htmlFor="camp-budget" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Бюджет (₽) / Окно (дн.)
                </label>
                <div className="grid grid-cols-2 gap-1">
                  <input
                    id="camp-budget"
                    type="number"
                    min={0}
                    value={campBudgetRub}
                    onChange={(e) => setCampBudgetRub(Math.max(0, Number(e.target.value) || 0))}
                    aria-label="Бюджет кампании в рублях"
                    className="font-mono-tabular h-[34px] w-full rounded-xl px-2 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                  <input
                    type="number"
                    min={1}
                    max={90}
                    value={campAttributionDays}
                    onChange={(e) =>
                      setCampAttributionDays(Math.max(1, Math.min(90, Number(e.target.value) || 14)))
                    }
                    aria-label="Окно атрибуции в днях"
                    className="font-mono-tabular h-[34px] w-full rounded-xl px-2 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="camp-bonus" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Сгораемые бонусы (Б)
                </label>
                <input
                  id="camp-bonus"
                  type="number"
                  min={0}
                  max={50000}
                  value={campBonusAmount}
                  onChange={(e) => {
                    setCampBonusAmount(Math.max(0, Number(e.target.value) || 0));
                    setCampPreview(null);
                  }}
                  className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div>
                <label htmlFor="camp-days" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Срок бонусов (дн.)
                </label>
                <input
                  id="camp-days"
                  type="number"
                  min={1}
                  max={365}
                  value={campBonusDays}
                  onChange={(e) => setCampBonusDays(Math.max(1, Number(e.target.value) || 7))}
                  className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>

            <div>
              <label htmlFor="camp-msg" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Текст сообщения
              </label>
              <textarea
                id="camp-msg"
                rows={3}
                value={campMessage}
                onChange={(e) => setCampMessage(e.target.value)}
                className="w-full rounded-xl p-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                disabled={campPreviewBusy}
                onClick={() => void handlePreviewCampaign()}
                className="h-9 flex-1 rounded-xl text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                {campPreviewBusy ? 'Считаем…' : '1. Проверить аудиторию'}
              </button>
              <button
                type="button"
                disabled={
                  campLaunchBusy ||
                  !campName.trim() ||
                  !campMessage.trim() ||
                  Boolean(campPreview && !campPreview.channelReady)
                }
                onClick={() => void handleLaunchCampaign()}
                className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold disabled:opacity-50"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                <SendSquareIcon size={14} />
                <span>
                  {campPreview && !campPreview.channelReady
                    ? 'Канал не настроен'
                    : campLaunchBusy
                      ? 'Отправляем…'
                      : '2. Запустить'}
                </span>
              </button>
            </div>

            {campPreview && (
              <div
                className="space-y-2.5 rounded-xl p-3.5 text-xs"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Предпросмотр аудитории ({RFM_LABELS[campPreview.targetSegment].label})
                  </span>
                  {campPreview.channelReady ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600">
                      <CheckCircleIcon size={13} />
                      Канал готов
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600">
                      <DangerTriangleIcon size={13} />
                      Канал не настроен
                    </span>
                  )}
                </div>

                {campPreview.channelWarning && (
                  <div
                    className="rounded-lg p-2.5 text-[11px] font-medium"
                    style={{
                      backgroundColor: 'rgba(217, 119, 6, 0.12)',
                      border: '1px solid rgba(217, 119, 6, 0.35)',
                      color: '#D97706',
                    }}
                  >
                    {campPreview.channelWarning}
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg p-2" style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)' }}>
                    <div className="text-[10.5px]" style={{ color: 'var(--restavo-muted)' }}>В сегменте</div>
                    <div className="font-mono-tabular text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                      {campPreview.matchedCustomersCount}
                    </div>
                  </div>
                  <div className="rounded-lg p-2" style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)' }}>
                    <div className="text-[10.5px]" style={{ color: 'var(--restavo-muted)' }}>Доступны</div>
                    <div className="font-mono-tabular text-sm font-bold text-emerald-600">
                      {campPreview.reachableCount}
                    </div>
                  </div>
                  <div className="rounded-lg p-2" style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)' }}>
                    <div className="text-[10.5px]" style={{ color: 'var(--restavo-muted)' }}>Пропущено</div>
                    <div className="font-mono-tabular text-sm font-bold text-amber-600">
                      {campPreview.skippedCount}
                    </div>
                  </div>
                </div>

                {campPreview.estimatedBonusBudget > 0 && (
                  <div className="text-[11px]" style={{ color: 'var(--restavo-text)' }}>
                    Бюджет сгорающих FIFO-бонусов:{' '}
                    <strong className="font-mono-tabular" style={{ color: 'var(--restavo-accent)' }}>
                      {campPreview.estimatedBonusBudget.toLocaleString('ru-RU')} Б
                    </strong>{' '}
                    (на {campBonusDays} дн.)
                  </div>
                )}

                {campPreview.sampleRecipients.length > 0 && (
                  <div className="max-h-36 space-y-1 overflow-y-auto border-t pt-2" style={{ borderColor: 'var(--restavo-border)' }}>
                    {campPreview.sampleRecipients.map((r) => (
                      <div key={r.customerId} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="truncate" style={{ color: 'var(--restavo-heading)' }}>
                          {r.name} · <span className="font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>{r.phone}</span>
                        </span>
                        <span
                          className="shrink-0 font-medium"
                          style={{ color: r.reachable ? '#059669' : '#D97706' }}
                        >
                          {r.reachable ? 'Ок' : r.skipReason}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="restavo-surface space-y-3 p-5 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  История кампаний и реальная атрибуция
                </h3>
                <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Заказы и выручка считаются только по реальным заказам после отправки кампании или по её промокоду.
                </p>
              </div>
              <button
                type="button"
                disabled={campReconcileBusy}
                onClick={() => void handleReconcileAttribution()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                <RefreshCircleIcon size={14} />
                <span>{campReconcileBusy ? 'Сверяем…' : 'Пересчитать атрибуцию'}</span>
              </button>
            </div>

            {displayedCampaigns.length === 0 ? (
              <div className="p-6 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Кампаний пока не запускалось.
              </div>
            ) : (
              <div className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                {displayedCampaigns.map((camp) => {
                  const st = CAMPAIGN_STATUS_META[camp.status] ?? CAMPAIGN_STATUS_META.draft;
                  return (
                    <div key={camp.id} className="space-y-1.5 py-3.5 first:pt-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                            {camp.name}
                          </span>
                          <span className="text-[11px] font-semibold" style={{ color: st.color }}>
                            · {st.label}
                          </span>
                        </div>
                        <span className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-muted)' }}>
                          {camp.createdAt}
                        </span>
                      </div>
                      <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                        {camp.message}
                      </p>
                      {camp.lastError && (
                        <div className="text-[11px] font-medium text-red-600">{camp.lastError}</div>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                        <div className="flex flex-wrap gap-x-4 gap-y-1">
                          <span>
                            Сегмент:{' '}
                            <strong style={{ color: RFM_LABELS[camp.targetSegment].color }}>
                              {RFM_LABELS[camp.targetSegment].label}
                            </strong>
                          </span>
                          <span>
                            Канал: <strong>{CHANNEL_LABELS[camp.channel] ?? camp.channel}</strong>
                          </span>
                          <span>
                            Доставлено:{' '}
                            <strong className="font-mono-tabular">
                              {camp.sentCount}
                              {camp.targetCount !== undefined ? ` / ${camp.targetCount}` : ''}
                            </strong>
                          </span>
                          {(camp.failedCount ?? 0) > 0 && (
                            <span className="text-red-600">
                              Ошибок: <strong className="font-mono-tabular">{camp.failedCount}</strong>
                            </span>
                          )}
                          {(camp.skippedCount ?? 0) > 0 && (
                            <span className="text-amber-600">
                              Пропущено: <strong className="font-mono-tabular">{camp.skippedCount}</strong>
                            </span>
                          )}
                          {(camp.bonusGrantedTotal ?? 0) > 0 && (
                            <span>
                              Начислено:{' '}
                              <strong className="font-mono-tabular" style={{ color: 'var(--restavo-accent)' }}>
                                {camp.bonusGrantedTotal?.toLocaleString('ru-RU')} Б
                              </strong>
                            </span>
                          )}
                          <span>
                            Заказов: <strong className="font-mono-tabular">{camp.ordersConverted}</strong>
                          </span>
                          <span>
                            Выручка:{' '}
                            <strong className="font-mono-tabular text-emerald-600">
                              {(camp.netRevenueGenerated ?? camp.revenueGenerated).toLocaleString('ru-RU')} ₽
                            </strong>
                          </span>
                          {(camp.refundedRevenue ?? 0) > 0 && (
                            <span className="text-red-600">
                              Возвраты:{' '}
                              <strong className="font-mono-tabular">
                                −{camp.refundedRevenue?.toLocaleString('ru-RU')} ₽
                              </strong>
                            </span>
                          )}
                          {typeof camp.roiPercent === 'number' && (
                            <span>
                              ROI:{' '}
                              <strong
                                className="font-mono-tabular"
                                style={{ color: camp.roiPercent >= 0 ? '#059669' : '#DC2626' }}
                              >
                                {camp.roiPercent > 0 ? `+${camp.roiPercent}` : camp.roiPercent}%
                              </strong>
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => void openDeliveriesDrawer(camp)}
                          className="inline-flex items-center gap-1 font-semibold whitespace-nowrap"
                          style={{ color: 'var(--restavo-accent)' }}
                        >
                          <HistoryIcon size={14} />
                          <span>Журнал доставок</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Promotion AST Builder Drawer (Chapter 19: 12 Templates, Gemini AI Draft, AST, Scope, Gifts, N+M) */}
      <PromotionAstBuilderDrawer
        opened={wizardOpen}
        onClose={() => setWizardOpen(false)}
        editingPromoId={editingPromoId}
        draftPromo={draftPromo}
        setDraftPromo={setDraftPromo}
        onSave={handleSavePromo}
        saving={promoSaving}
        branches={branches}
        categories={categories}
        products={products}
        maxDiscountCapPercent={brandSettings.maxDiscountCapPercent}
        compatibilityGroups={compatMatrix.groups}
        notifyInfo={(msg) => notifyInfo(msg)}
      />

      {/* Campaign Deliveries Drawer */}
      <Drawer
        opened={Boolean(deliveryDrawerCampaign)}
        onClose={() => setDeliveryDrawerCampaign(null)}
        position="right"
        size="lg"
        title={deliveryDrawerCampaign ? `Журнал доставок: ${deliveryDrawerCampaign.name}` : ''}
      >
        {deliveryDrawerCampaign && (
          <div className="space-y-4 py-2 text-xs">
            <div className="grid grid-cols-3 gap-2">
              <div className="restavo-section-bg p-3">
                <div style={{ color: 'var(--restavo-muted)' }}>Доставлено</div>
                <div className="font-mono-tabular mt-1 text-base font-bold text-emerald-600">
                  {deliveryDrawerCampaign.sentCount}
                </div>
              </div>
              <div className="restavo-section-bg p-3">
                <div style={{ color: 'var(--restavo-muted)' }}>Ошибок</div>
                <div className="font-mono-tabular mt-1 text-base font-bold text-red-600">
                  {deliveryDrawerCampaign.failedCount ?? 0}
                </div>
              </div>
              <div className="restavo-section-bg p-3">
                <div style={{ color: 'var(--restavo-muted)' }}>Пропущено</div>
                <div className="font-mono-tabular mt-1 text-base font-bold text-amber-600">
                  {deliveryDrawerCampaign.skippedCount ?? 0}
                </div>
              </div>
            </div>

            {deliveriesLoading ? (
              <div className="p-6 text-center" style={{ color: 'var(--restavo-muted)' }}>
                Загрузка доставок…
              </div>
            ) : campaignDeliveries.length === 0 ? (
              <div className="restavo-section-bg p-4 text-center" style={{ color: 'var(--restavo-muted)' }}>
                Записей о доставке для этой кампании нет.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border" style={{ borderColor: 'var(--restavo-border)' }}>
                <table className="w-full text-left text-xs">
                  <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                    <tr className="border-b text-[11px]" style={{ borderColor: 'var(--restavo-border)' }}>
                      <th className="px-3 py-2.5 font-medium">Гость</th>
                      <th className="px-3 py-2.5 font-medium">Статус</th>
                      <th className="px-3 py-2.5 text-right font-medium">Бонус</th>
                      <th className="px-3 py-2.5 font-medium">Детали</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                    {campaignDeliveries.map((d) => {
                      const st = DELIVERY_STATUS_META[d.status];
                      return (
                        <tr key={d.id}>
                          <td className="px-3 py-2">
                            <div className="font-medium" style={{ color: 'var(--restavo-heading)' }}>
                              {d.customerName}
                            </div>
                            <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                              {d.phoneDigits}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-semibold" style={{ color: st.color }}>
                            {st.label}
                          </td>
                          <td className="font-mono-tabular whitespace-nowrap px-3 py-2 text-right">
                            {d.bonusGranted > 0 ? `+${d.bonusGranted} Б` : '—'}
                          </td>
                          <td className="px-3 py-2 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            {d.errorMessage || (d.providerMessageId ? `ID: ${d.providerMessageId}` : 'OK')}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Drawer>

      {/* Customer Profile Drawer */}
      <Drawer
        opened={Boolean(selectedCustomer)}
        onClose={() => setSelectedCustomerId(null)}
        position="right"
        size="md"
        title={selectedCustomer?.name ?? ''}
      >
        {selectedCustomer && (
          <div className="space-y-4 py-2 text-xs">
            <div className="space-y-1">
              <div className="font-mono-tabular text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                {selectedCustomer.phone}
              </div>
              <div style={{ color: 'var(--restavo-muted)' }}>
                Сегмент:{' '}
                <strong style={{ color: RFM_LABELS[selectedCustomer.segment].color }}>
                  {RFM_LABELS[selectedCustomer.segment].label}
                </strong>{' '}
                · Любимое блюдо: {selectedCustomer.favoriteDish}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="restavo-section-bg p-3">
                <div style={{ color: 'var(--restavo-muted)' }}>LTV</div>
                <div className="font-mono-tabular mt-1 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                  {selectedCustomer.totalSpent.toLocaleString('ru-RU')} ₽
                </div>
              </div>
              <div className="restavo-section-bg p-3">
                <div style={{ color: 'var(--restavo-muted)' }}>Ср. чек</div>
                <div className="font-mono-tabular mt-1 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                  {selectedCustomer.avgCheck.toLocaleString('ru-RU')} ₽
                </div>
              </div>
              <div className="restavo-section-bg p-3">
                <div style={{ color: 'var(--restavo-muted)' }}>Бонусы</div>
                <div className="font-mono-tabular mt-1 text-sm font-bold" style={{ color: 'var(--restavo-accent)' }}>
                  {selectedCustomer.bonusBalance} Б
                </div>
                {(selectedCustomer.bonusHeld ?? 0) > 0 && (
                  <div className="font-mono-tabular text-[10.5px] text-amber-600">
                    резерв {selectedCustomer.bonusHeld} Б
                  </div>
                )}
              </div>
            </div>

            <CustomerCrmEditPanel
              customer={selectedCustomer}
              onUpdated={async () => {
                await refreshAdminWorkspace();
                await loadRfmData();
              }}
              notifySuccess={notifySuccess}
              notifyInfo={notifyInfo}
            />

            <div className="restavo-section-bg space-y-2.5 p-3.5">
              <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Ручная корректировка бонусов (с обязательной причиной)
              </div>
              <div className="flex gap-2">
                <input
                  type="number"
                  value={bonusAdjustDelta}
                  onChange={(e) => setBonusAdjustDelta(Number(e.target.value))}
                  aria-label="Сумма корректировки бонусов"
                  className="font-mono-tabular h-9 w-24 rounded-lg px-2 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
                <input
                  type="text"
                  value={bonusAdjustReason}
                  onChange={(e) => setBonusAdjustReason(e.target.value)}
                  aria-label="Причина корректировки бонусов"
                  className="h-9 flex-1 rounded-lg px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <button
                type="button"
                onClick={() => void applyManualBonus()}
                className="h-8 rounded-lg px-3 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                Применить корректировку
              </button>
            </div>

            <div className="restavo-section-bg space-y-2.5 p-3.5">
              <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Ручное назначение уровня лояльности
              </div>
              <div className="grid grid-cols-2 gap-2">
                <ThemedSelect
                  size="xs"
                  placeholder="Выберите уровень"
                  value={overrideTierName || bonusProgram.tiers[bonusProgram.tiers.length - 1]?.name || ''}
                  onChange={(val) => val && setOverrideTierName(val)}
                  data={bonusProgram.tiers.map((t) => ({
                    value: t.name,
                    label: `${t.name} (${t.cashbackPercent}%)`,
                  }))}
                  allowDeselect={false}
                />
                <input
                  type="number"
                  min={1}
                  placeholder="Срок (дн., пусто = бесср.)"
                  value={overrideDays}
                  onChange={(e) => setOverrideDays(e.target.value)}
                  className="font-mono-tabular h-[34px] rounded-lg px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <input
                type="text"
                placeholder="Причина назначения (например, VIP-партнёр)"
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                className="h-8 w-full rounded-lg px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-surface)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
              <button
                type="button"
                disabled={overrideBusy || overrideReason.trim().length < 3}
                onClick={async () => {
                  const chosenTier = overrideTierName || bonusProgram.tiers[bonusProgram.tiers.length - 1]?.name;
                  if (!chosenTier || overrideReason.trim().length < 3) return;
                  setOverrideBusy(true);
                  try {
                    const days = overrideDays.trim() ? Math.max(1, Math.round(Number(overrideDays))) : null;
                    const res = await apiV1.setCustomerTierOverride(selectedCustomer.id, {
                      tierName: chosenTier,
                      reason: overrideReason.trim(),
                      expiresInDays: days,
                    });
                    setCustomerLedger((prev) => ({
                      ...prev,
                      tierOverrides: [res.override, ...prev.tierOverrides],
                    }));
                    notifySuccess('Уровень назначен вручную', `${selectedCustomer.name} → ${chosenTier}`);
                    setOverrideReason('');
                    setOverrideDays('');
                  } catch (err) {
                    notifyInfo('Не удалось назначить уровень', err instanceof Error ? err.message : undefined);
                  } finally {
                    setOverrideBusy(false);
                  }
                }}
                className="h-8 rounded-lg px-3 text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-surface)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                {overrideBusy ? 'Сохраняем…' : 'Назначить уровень'}
              </button>

              {customerLedger.tierOverrides.length > 0 && (
                <div className="space-y-1 border-t pt-2" style={{ borderColor: 'var(--restavo-border)' }}>
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                    Активные назначения уровня:
                  </div>
                  {customerLedger.tierOverrides.slice(0, 3).map((ov) => (
                    <div key={ov.id} className="text-[11px]" style={{ color: 'var(--restavo-text)' }}>
                      <strong>{ov.tierName}</strong> — {ov.reason}{' '}
                      <span style={{ color: 'var(--restavo-muted)' }}>({ov.createdAt})</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Active FIFO Bonus Lots */}
            {customerLedger.lots.length > 0 && (
              <div className="space-y-2 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
                <div className="flex items-center justify-between">
                  <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Активные FIFO-партии бонусов
                  </span>
                  <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    {customerLedger.lots.filter((l) => l.status === 'active').length} акт.
                  </span>
                </div>
                <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                  {customerLedger.lots
                    .filter((l) => l.status === 'active' && l.remainingAmount > 0)
                    .map((lot) => (
                      <div
                        key={lot.id}
                        className="restavo-section-bg flex items-center justify-between gap-2 p-2"
                      >
                        <div className="min-w-0">
                          <div className="font-medium" style={{ color: 'var(--restavo-heading)' }}>
                            {lot.sourceType}
                          </div>
                          <div className="text-[10.5px]" style={{ color: 'var(--restavo-muted)' }}>
                            {lot.expiresAtMs
                              ? `Сгорает: ${new Date(lot.expiresAtMs).toLocaleDateString('ru-RU')}`
                              : 'Бессрочная партия'}
                          </div>
                        </div>
                        <div className="font-mono-tabular shrink-0 text-right font-semibold" style={{ color: 'var(--restavo-accent)' }}>
                          {lot.remainingAmount} Б
                          {lot.heldAmount > 0 && (
                            <span className="ml-1 text-[10px] text-amber-600">(резерв {lot.heldAmount})</span>
                          )}
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}

            {selectedCustomer.operatorNote && (
              <div className="space-y-1">
                <div className="font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                  Заметка оператора
                </div>
                <div style={{ color: 'var(--restavo-text)' }}>{selectedCustomer.operatorNote}</div>
              </div>
            )}

            {/* PostgreSQL Bonus Transaction Ledger */}
            <div className="space-y-2 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <div className="flex items-center justify-between">
                <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  История бонусных операций
                </span>
                <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  {customerLedger.transactions.length} зап.
                </span>
              </div>
              {customerLedger.loading ? (
                <div className="restavo-section-bg p-3 text-center" style={{ color: 'var(--restavo-muted)' }}>
                  Загрузка операций…
                </div>
              ) : customerLedger.transactions.length === 0 ? (
                <div className="restavo-section-bg p-3 text-center" style={{ color: 'var(--restavo-muted)' }}>
                  Бонусных операций пока нет — начисления появятся после выполнения заказа или корректировки.
                </div>
              ) : (
                <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                  {customerLedger.transactions.map((tx) => (
                    <div
                      key={tx.id}
                      className="restavo-section-bg flex items-start justify-between gap-2 p-2.5"
                    >
                      <div className="min-w-0">
                        <div className="font-medium leading-snug" style={{ color: 'var(--restavo-heading)' }}>
                          {tx.reason}
                        </div>
                        <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {tx.createdAt} · {tx.actorName} · остаток {tx.balanceAfter} Б
                        </div>
                      </div>
                      <span
                        className="font-mono-tabular shrink-0 font-bold"
                        style={{ color: tx.amount >= 0 ? '#059669' : '#DC2626' }}
                      >
                        {tx.amount >= 0 ? `+${tx.amount}` : tx.amount} Б
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Guest Recent Orders */}
            {customerLedger.orders.length > 0 && (
              <div className="space-y-2 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
                <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Последние заказы гостя ({customerLedger.orders.length})
                </div>
                <div className="space-y-1.5">
                  {customerLedger.orders.slice(0, 5).map((ord) => (
                    <div
                      key={ord.id}
                      className="restavo-section-bg flex items-center justify-between gap-2 p-2.5"
                    >
                      <div className="min-w-0">
                        <div className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {ord.orderNumber} · {ord.branchName}
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {ord.createdAt} · {ord.items.map((i) => `${i.quantity}× ${i.productName}`).join(', ')}
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono-tabular">
                        <div className="font-bold" style={{ color: 'var(--restavo-heading)' }}>
                          {ord.total.toLocaleString('ru-RU')} ₽
                        </div>
                        {ord.bonusSpent > 0 && (
                          <div className="text-[10px]" style={{ color: 'var(--restavo-accent)' }}>
                            −{ord.bonusSpent} Б
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}
