import React, { useEffect, useState } from 'react';
import { CheckCircleIcon, MoonIcon, Sun2Icon } from '../icons/SolarIcons';
import { apiV1 } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import type {
  CartCheckoutPolicy,
  CheckoutFlowMode,
  CheckoutPolicyConfig,
  ManualOrderPricePolicy,
  RepeatOrderUnavailablePolicy,
} from '../../types/domain';
import { DEFAULT_CART_CHECKOUT_POLICY } from '../../utils/commerceEngine';
import { ADMIN_THEME_PRESETS, contrastRatio, getAccessibleOnAccent } from '../../utils/themeEngine';
import { DatabaseBackupCard } from '../common/DatabaseBackupCard';
import { PaymentGatewaySection } from './PaymentGatewaySection';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';
import { ThemedSelect } from '../ui/ThemedSelect';

const INITIAL_CHECKOUT_POLICY: CheckoutPolicyConfig = {
  flowMode: 'single_step',
  quoteTtlMinutes: 15,
  paymentHoldTtlMinutes: 20,
  requirePhone: true,
  requireEmail: false,
  requireDeliveryDetails: true,
  allowManualOrderCreate: true,
  editableStatuses: ['NEW', 'ACCEPTED', 'PREPARING'],
  manualPricePolicy: 'recalculate_current',
  consentThresholdRub: 100,
  allowPaymentSwitchWhilePending: true,
  zeroAmountAutoPaid: true,
};

export function SettingsView() {
  const {
    brandSettings,
    setBrandSettings,
    adminTheme,
    toggleAdminThemeMode,
    applyAdminPreset,
    setAdminCustomAccent,
    saSecrets,
    integrationsStatus,
    license,
    branches,
    effectiveRole,
    setActiveSection,
    notifySuccess,
    notifyInfo,
  } = usePlatform();

  const [configRegistry, setConfigRegistry] = useState<
    { key: string; owner: string; section: string; storage: string; updatedAt: string | null }[]
  >([]);

  const [cartPolicy, setCartPolicy] = useState<CartCheckoutPolicy>(DEFAULT_CART_CHECKOUT_POLICY);
  const [savedCartPolicy, setSavedCartPolicy] = useState<CartCheckoutPolicy>(DEFAULT_CART_CHECKOUT_POLICY);
  const [savingCartPolicy, setSavingCartPolicy] = useState(false);
  const [checkoutPolicy, setCheckoutPolicy] = useState<CheckoutPolicyConfig>(INITIAL_CHECKOUT_POLICY);
  const [savedCheckoutPolicy, setSavedCheckoutPolicy] = useState<CheckoutPolicyConfig>(INITIAL_CHECKOUT_POLICY);
  const [savingCheckoutPolicy, setSavingCheckoutPolicy] = useState(false);
  const isSettingsDirty =
    JSON.stringify(cartPolicy) !== JSON.stringify(savedCartPolicy) ||
    JSON.stringify(checkoutPolicy) !== JSON.stringify(savedCheckoutPolicy);
  useUnsavedChanges('settings_policies', isSettingsDirty, 'Настройки политик корзины и чекаута');

  useEffect(() => {
    let active = true;
    apiV1
      .getAdminCartPolicy()
      .then((res) => {
        if (active && res.policy) {
          setCartPolicy(res.policy);
          setSavedCartPolicy(res.policy);
        }
      })
      .catch(() => {
        // default fallback
      });
    apiV1
      .getAdminCheckoutPolicy()
      .then((res) => {
        if (active && res.policy) {
          setCheckoutPolicy(res.policy);
          setSavedCheckoutPolicy(res.policy);
        }
      })
      .catch(() => {
        // default fallback
      });
    apiV1
      .getConfigRegistry()
      .then((res) => {
        if (active && res.registry) setConfigRegistry(res.registry);
      })
      .catch(() => {
        // optional
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSaveCartPolicy = async () => {
    setSavingCartPolicy(true);
    try {
      const res = await apiV1.saveAdminCartPolicy(cartPolicy);
      setCartPolicy(res.policy);
      setSavedCartPolicy(res.policy);
      notifySuccess(
        'Политика корзины сохранена',
        'Пороги ревалидации, правила повтора заказа и предупреждение об аллергенах обновлены',
      );
    } catch (err) {
      notifyInfo('Не удалось сохранить политику корзины', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingCartPolicy(false);
    }
  };

  const handleSaveCheckoutPolicy = async () => {
    setSavingCheckoutPolicy(true);
    try {
      const res = await apiV1.saveAdminCheckoutPolicy(checkoutPolicy);
      setCheckoutPolicy(res.policy);
      setSavedCheckoutPolicy(res.policy);
      notifySuccess(
        'Настройки оформления заказа сохранены',
        `TTL расчёта: ${res.policy.quoteTtlMinutes} мин · резерв оплаты: ${res.policy.paymentHoldTtlMinutes} мин`,
      );
    } catch (err) {
      notifyInfo('Не удалось сохранить настройки чекаута', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingCheckoutPolicy(false);
    }
  };

  const accentContrast = contrastRatio(getAccessibleOnAccent(adminTheme.customAccent), adminTheme.customAccent);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
          Настройки владельца и тема админки
        </h2>
        <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
          Только безопасные и понятные параметры бренда — технические ключи и логи скрыты в контуре Супер-админа
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Brand & Russian Social Links */}
        <section className="restavo-surface lg:col-span-7 p-5 space-y-5">
          <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Бренд, префикс заказов и каналы связи
          </h3>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="st-brand" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Название бренда (White-label)
              </label>
              <input
                id="st-brand"
                type="text"
                value={brandSettings.brandName}
                onChange={(e) => setBrandSettings((prev) => ({ ...prev, brandName: e.target.value }))}
                className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              />
            </div>
            <div>
              <label htmlFor="st-prefix" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Префикс номеров заказов
              </label>
              <input
                id="st-prefix"
                type="text"
                maxLength={5}
                value={brandSettings.orderPrefix}
                onChange={(e) => setBrandSettings((prev) => ({ ...prev, orderPrefix: e.target.value.toUpperCase() }))}
                className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm uppercase outline-none"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              />
            </div>
            <div>
              <label htmlFor="st-phone" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Телефон поддержки
              </label>
              <input
                id="st-phone"
                type="text"
                value={brandSettings.supportPhone}
                onChange={(e) => setBrandSettings((prev) => ({ ...prev, supportPhone: e.target.value }))}
                className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm outline-none"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              />
            </div>
            <div>
              <label htmlFor="st-email" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Email для гостей
              </label>
              <input
                id="st-email"
                type="email"
                value={brandSettings.supportEmail}
                onChange={(e) => setBrandSettings((prev) => ({ ...prev, supportEmail: e.target.value }))}
                className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              />
            </div>
          </div>

          <div className="space-y-3 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
            <div className="text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
              Соцсети и геосервисы РФ/СНГ
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {(
                [
                  { key: 'telegram', label: 'Telegram' },
                  { key: 'vk', label: 'ВКонтакте' },
                  { key: 'yandexMaps', label: 'Яндекс.Карты' },
                  { key: 'twoGis', label: '2ГИС' },
                  { key: 'whatsapp', label: 'WhatsApp' },
                ] as const
              ).map((social) => (
                <div key={social.key}>
                  <label htmlFor={`soc-${social.key}`} className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    {social.label}
                  </label>
                  <input
                    id={`soc-${social.key}`}
                    type="url"
                    value={brandSettings.links[social.key]}
                    onChange={(e) =>
                      setBrandSettings((prev) => ({
                        ...prev,
                        links: { ...prev.links, [social.key]: e.target.value },
                      }))
                    }
                    className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                  />
                </div>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => notifySuccess('Настройки бренда сохранены', 'Обновлены контакты и ссылки на витрине')}
            className="h-10 rounded-xl px-5 text-xs font-semibold"
            style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
          >
            Сохранить настройки
          </button>

          {/* Chapter 08: Cart Revalidation, Repeat Order & Allergen Policy */}
          <div className="space-y-4 pt-5" style={{ borderTop: '1px solid var(--restavo-border)' }}>
            <div>
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Корзина, ревалидация цен и аллергены
              </h3>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Порог обязательного подтверждения изменения цены, поведение при повторе заказа и текст предупреждения об аллергенах
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="cp-pct" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Порог подтверждения цены (%)
                </label>
                <input
                  id="cp-pct"
                  type="number"
                  min={0}
                  max={100}
                  value={cartPolicy.priceChangeConfirmThresholdPercent}
                  onChange={(e) =>
                    setCartPolicy((prev) => ({
                      ...prev,
                      priceChangeConfirmThresholdPercent: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                    }))
                  }
                  className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>

              <div>
                <label htmlFor="cp-rub" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Порог подтверждения цены (₽)
                </label>
                <input
                  id="cp-rub"
                  type="number"
                  min={0}
                  max={100000}
                  value={cartPolicy.priceChangeConfirmThresholdRub}
                  onChange={(e) =>
                    setCartPolicy((prev) => ({
                      ...prev,
                      priceChangeConfirmThresholdRub: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>
            </div>

            <ThemedSelect
              id="cp-repeat-policy"
              label="Если опция из прошлого заказа в стоп-листе при повторе"
              value={cartPolicy.repeatOrderUnavailablePolicy}
              onChange={(val) =>
                val &&
                setCartPolicy((prev) => ({
                  ...prev,
                  repeatOrderUnavailablePolicy: val as RepeatOrderUnavailablePolicy,
                }))
              }
              data={[
                { value: 'require_confirm', label: 'Запросить повторный выбор у гостя (без подмен)' },
                { value: 'drop_unavailable_option', label: 'Убрать недоступные необязательные опции с уведомлением' },
                { value: 'block_item', label: 'Заблокировать позицию целиком до ручного выбора' },
              ]}
              allowDeselect={false}
            />

            <div>
              <label htmlFor="cp-allergens" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Предупреждение об аллергенах (витрина и корзина)
              </label>
              <textarea
                id="cp-allergens"
                rows={2}
                value={cartPolicy.allergenWarningText}
                onChange={(e) => setCartPolicy((prev) => ({ ...prev, allergenWarningText: e.target.value }))}
                className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              />
            </div>

            <ThemedCheckbox
              id="cp-missing-nutrition"
              checked={cartPolicy.showMissingNutritionNotice}
              onChange={(checked) =>
                setCartPolicy((prev) => ({ ...prev, showMissingNutritionNotice: checked }))
              }
              label="Показывать пометку о неполных КБЖУ для модификаторов без нутриентных данных"
              description="Система никогда не выдумывает недостающие белки, жиры и углеводы."
            />

            <div>
              <button
                type="button"
                disabled={savingCartPolicy}
                onClick={handleSaveCartPolicy}
                className="h-10 rounded-xl px-5 text-xs font-semibold disabled:opacity-50"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                {savingCartPolicy ? 'Сохраняем…' : 'Сохранить политику корзины'}
              </button>
            </div>
          </div>

          {/* Chapter 09: Unified Checkout Policy (Quote, Holds, Manual Orders & Edits) */}
          <div className="space-y-4 pt-4" style={{ borderTop: '1px solid var(--restavo-border)' }}>
            <div>
              <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Оформление заказа (Quote, резервы и коррекция)
              </h4>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Единый транзакционный конвейер расчёта, удержаний на оплату и правил ручной коррекции заказов
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="chk-quote-ttl" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  TTL расчёта Quote (мин)
                </label>
                <input
                  id="chk-quote-ttl"
                  type="number"
                  min={2}
                  max={60}
                  value={checkoutPolicy.quoteTtlMinutes}
                  onChange={(e) =>
                    setCheckoutPolicy((prev) => ({
                      ...prev,
                      quoteTtlMinutes: Math.max(2, Math.min(60, Number(e.target.value) || 15)),
                    }))
                  }
                  className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>

              <div>
                <label htmlFor="chk-hold-ttl" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Таймаут резерва оплаты (мин)
                </label>
                <input
                  id="chk-hold-ttl"
                  type="number"
                  min={5}
                  max={120}
                  value={checkoutPolicy.paymentHoldTtlMinutes}
                  onChange={(e) =>
                    setCheckoutPolicy((prev) => ({
                      ...prev,
                      paymentHoldTtlMinutes: Math.max(5, Math.min(120, Number(e.target.value) || 20)),
                    }))
                  }
                  className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>

              <div>
                <label htmlFor="chk-consent-rub" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Порог согласия при коррекции (₽)
                </label>
                <input
                  id="chk-consent-rub"
                  type="number"
                  min={0}
                  max={50000}
                  value={checkoutPolicy.consentThresholdRub}
                  onChange={(e) =>
                    setCheckoutPolicy((prev) => ({
                      ...prev,
                      consentThresholdRub: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <ThemedSelect
                id="chk-flow-mode"
                label="Режим оформления на витрине"
                size="xs"
                value={checkoutPolicy.flowMode}
                onChange={(val) =>
                  val && setCheckoutPolicy((prev) => ({ ...prev, flowMode: val as CheckoutFlowMode }))
                }
                data={[
                  { value: 'single_step', label: 'Одношаговый чекаут' },
                  { value: 'multi_step', label: 'Пошаговый чекаут' },
                ]}
                allowDeselect={false}
              />

              <ThemedSelect
                id="chk-price-policy"
                label="Пересчёт цен при ручной коррекции"
                size="xs"
                value={checkoutPolicy.manualPricePolicy}
                onChange={(val) =>
                  val &&
                  setCheckoutPolicy((prev) => ({
                    ...prev,
                    manualPricePolicy: val as ManualOrderPricePolicy,
                  }))
                }
                data={[
                  { value: 'recalculate_current', label: 'По текущим ценам каталога' },
                  { value: 'keep_original_unit_prices', label: 'Сохранять исходные цены заказа' },
                ]}
                allowDeselect={false}
              />
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <ThemedCheckbox
                id="chk-allow-switch"
                checked={checkoutPolicy.allowPaymentSwitchWhilePending}
                onChange={(checked) =>
                  setCheckoutPolicy((prev) => ({ ...prev, allowPaymentSwitchWhilePending: checked }))
                }
                label="Разрешить смену способа оплаты до оплаты"
                description="Отменяет предыдущую pending-сессию и создаёт новую безопасно."
              />
              <ThemedCheckbox
                id="chk-zero-auto"
                checked={checkoutPolicy.zeroAmountAutoPaid}
                onChange={(checked) =>
                  setCheckoutPolicy((prev) => ({ ...prev, zeroAmountAutoPaid: checked }))
                }
                label="Автооплата заказов на 0 ₽"
                description="При 100% покрытии скидкой или бонусами платёжный шлюз пропускается."
              />
              <ThemedCheckbox
                id="chk-allow-manual"
                checked={checkoutPolicy.allowManualOrderCreate}
                onChange={(checked) =>
                  setCheckoutPolicy((prev) => ({ ...prev, allowManualOrderCreate: checked }))
                }
                label="Разрешить ручное создание заказов оператором"
                description="Доступно с доски заказов через единый конвейер Quote → Confirm."
              />
              <ThemedCheckbox
                id="chk-require-email"
                checked={checkoutPolicy.requireEmail}
                onChange={(checked) =>
                  setCheckoutPolicy((prev) => ({ ...prev, requireEmail: checked }))
                }
                label="Запрашивать обязательный email гостя"
                description="Для отправки электронного чека и уведомлений."
              />
            </div>

            <div>
              <button
                type="button"
                disabled={savingCheckoutPolicy}
                onClick={handleSaveCheckoutPolicy}
                className="h-10 rounded-xl px-5 text-xs font-semibold disabled:opacity-50"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                {savingCheckoutPolicy ? 'Сохраняем…' : 'Сохранить политику оформления'}
              </button>
            </div>
          </div>
        </section>

        {/* Right: Isolated Admin Panel Theme + Integrations Status */}
        <div className="lg:col-span-5 space-y-5">
          <section className="restavo-surface p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Тема самой админ-панели
                </h3>
                <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Не влияет на дизайн клиентской витрины
                </p>
              </div>
              <button
                type="button"
                onClick={toggleAdminThemeMode}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              >
                {adminTheme.mode === 'dark' ? <Sun2Icon size={16} /> : <MoonIcon size={16} />}
                <span>{adminTheme.mode === 'dark' ? 'Светлая' : 'Тёмная'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {ADMIN_THEME_PRESETS.map((preset) => {
                const active = adminTheme.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyAdminPreset(preset.id)}
                    className="flex items-center gap-2.5 rounded-xl p-3 text-left text-xs transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
                      border: active ? '1px solid var(--restavo-accent)' : '1px solid var(--restavo-border)',
                    }}
                  >
                    <span className="h-4 w-4 shrink-0 rounded-full" style={{ backgroundColor: preset.accent }} />
                    <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {preset.name}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-2 text-xs" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <label htmlFor="admin-accent-picker" className="font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Свой акцент админки (WCAG {accentContrast.toFixed(1)}:1)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="admin-accent-picker"
                  type="color"
                  value={adminTheme.customAccent}
                  onChange={(e) => setAdminCustomAccent(e.target.value)}
                  className="h-8 w-10 cursor-pointer rounded border-0 bg-transparent"
                />
                <span className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  {adminTheme.customAccent.toUpperCase()}
                </span>
              </div>
            </div>
          </section>

          {/* Safe Integration Status (no API keys shown to Owner) */}
          <section className="restavo-surface p-5 space-y-3">
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Подключённые модули и тариф
            </h3>
            <div className="divide-y text-xs" style={{ borderColor: 'var(--restavo-border)' }}>
              {[
                {
                  name: 'Эквайринг ЮKassa + 54-ФЗ',
                  ok: integrationsStatus.yookassaConfigured,
                  label: integrationsStatus.yookassaConfigured ? 'Боевой API' : 'Тест-шлюз',
                },
                {
                  name: 'Т-Банк СБП',
                  ok: integrationsStatus.tbankConfigured,
                  label: integrationsStatus.tbankConfigured ? 'Боевой API' : 'Тест-шлюз',
                },
                {
                  name: 'Telegram Bot (уведомления филиалам)',
                  ok: integrationsStatus.telegramConfigured,
                  label: integrationsStatus.telegramConfigured ? 'Бот активен' : 'Outbox-превью',
                },
                {
                  name: 'Яндекс.Доставка (автовызов)',
                  ok: saSecrets.yandexDeliveryConnected,
                  label: saSecrets.yandexDeliveryConnected ? 'Подключено' : 'Не активно',
                },
                {
                  name: `POS-синхронизация (${saSecrets.posProvider.toUpperCase()})`,
                  ok: saSecrets.posProvider !== 'none',
                  label: saSecrets.posProvider !== 'none' ? 'Подключено' : 'Не активно',
                },
              ].map((item) => (
                <div key={item.name} className="flex items-center justify-between py-2.5">
                  <span style={{ color: 'var(--restavo-text)' }}>{item.name}</span>
                  <span
                    className="inline-flex items-center gap-1 font-semibold"
                    style={{ color: item.ok ? '#059669' : 'var(--restavo-accent)' }}
                  >
                    {item.ok && <CheckCircleIcon size={14} />}
                    {item.label}
                  </span>
                </div>
              ))}
            </div>
            <div className="pt-2 text-xs" style={{ color: 'var(--restavo-muted)' }}>
              План: <strong style={{ color: 'var(--restavo-heading)' }}>{license.planName}</strong> · Филиалы:{' '}
              <span className="font-mono-tabular">
                {branches.length}/{license.maxBranches === null ? '∞' : license.maxBranches}
              </span>
            </div>
          </section>

          <DatabaseBackupCard />
        </div>
      </div>

      <PaymentGatewaySection
        defaultTab="methods"
        showAccountsTab={effectiveRole === 'SUPER_ADMIN'}
      />

      {configRegistry.length > 0 && (
        <section className="restavo-surface p-5 space-y-3">
          <div>
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Реестр конфигурации платформы (Single-Owner Registry)
            </h3>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              У каждого домена настроек ровно один владелец в PostgreSQL — без дублирующих экранов и скрытых копий.
            </p>
          </div>
          <div className="divide-y text-xs" style={{ borderColor: 'var(--restavo-border)' }}>
            {configRegistry.map((row) => (
              <div key={row.key} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    {row.owner}
                  </span>{' '}
                  <code className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    ({row.key})
                  </code>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    {row.updatedAt ? new Date(row.updatedAt).toLocaleString('ru-RU') : 'по умолчанию'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveSection(row.section as Parameters<typeof setActiveSection>[0])}
                    className="rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-accent)',
                    }}
                  >
                    Открыть
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
