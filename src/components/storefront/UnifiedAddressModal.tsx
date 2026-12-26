import React, { useEffect, useState } from 'react';
import type { AddressSuggestion, DeliveryCheckResult } from '../../types/domain';
import type { StorefrontPalette } from './storefrontTypes';
import { AddressAutocompleteInput } from './AddressAutocompleteInput';
import { CloseMarkIcon, DangerTriangleIcon, MapPointWaveIcon } from '../icons/SolarIcons';
import { useUnsavedChanges, useUnsavedChangesContext } from '../../context/UnsavedChangesContext';

export interface UnifiedAddressFormValues {
  address: string;
  entrance: string;
  apartment: string;
  intercom: string;
  floor: string;
  comment: string;
  lat?: number | null;
  lon?: number | null;
}

interface UnifiedAddressModalProps {
  opened: boolean;
  onClose: () => void;
  palette: StorefrontPalette;
  initialValues?: Partial<UnifiedAddressFormValues>;
  title?: string;
  submitLabel?: string;
  saving?: boolean;
  error?: string | null;
  deliveryCheck?: DeliveryCheckResult | null;
  checkingAddress?: boolean;
  onAddressPreviewChange?: (address: string, coords?: { lat: number | null; lon: number | null }) => void;
  onSubmit: (values: UnifiedAddressFormValues) => Promise<void> | void;
}

export function UnifiedAddressModal({
  opened,
  onClose,
  palette,
  initialValues,
  title = 'Добавить адрес доставки',
  submitLabel = 'Сохранить адрес',
  saving = false,
  error = null,
  deliveryCheck = null,
  checkingAddress = false,
  onAddressPreviewChange,
  onSubmit,
}: UnifiedAddressModalProps) {
  const [address, setAddress] = useState(initialValues?.address ?? '');
  const [entrance, setEntrance] = useState(initialValues?.entrance ?? '');
  const [apartment, setApartment] = useState(initialValues?.apartment ?? '');
  const [intercom, setIntercom] = useState(initialValues?.intercom ?? '');
  const [floor, setFloor] = useState(initialValues?.floor ?? '');
  const [comment, setComment] = useState(initialValues?.comment ?? '');
  const [lat, setLat] = useState<number | null>(initialValues?.lat ?? null);
  const [lon, setLon] = useState<number | null>(initialValues?.lon ?? null);
  const [localError, setLocalError] = useState<string | null>(null);
  const { confirmIfDirty } = useUnsavedChangesContext();

  const isAddressDirty =
    opened &&
    (address !== (initialValues?.address ?? '') ||
      entrance !== (initialValues?.entrance ?? '') ||
      apartment !== (initialValues?.apartment ?? '') ||
      intercom !== (initialValues?.intercom ?? '') ||
      floor !== (initialValues?.floor ?? '') ||
      comment !== (initialValues?.comment ?? ''));
  useUnsavedChanges('storefront_address_modal', isAddressDirty, 'Форма адреса доставки');

  const handleRequestClose = () => {
    confirmIfDirty(onClose, ['storefront_address_modal']);
  };

  useEffect(() => {
    if (!opened) return;
    setAddress(initialValues?.address ?? '');
    setEntrance(initialValues?.entrance ?? '');
    setApartment(initialValues?.apartment ?? '');
    setIntercom(initialValues?.intercom ?? '');
    setFloor(initialValues?.floor ?? '');
    setComment(initialValues?.comment ?? '');
    setLat(initialValues?.lat ?? null);
    setLon(initialValues?.lon ?? null);
    setLocalError(null);
  }, [opened, initialValues?.address, initialValues?.entrance, initialValues?.apartment, initialValues?.intercom, initialValues?.floor, initialValues?.comment, initialValues?.lat, initialValues?.lon]);

  if (!opened) return null;

  const handleSelectSuggestion = (s: AddressSuggestion) => {
    const val = s.value || s.unrestrictedValue || '';
    setAddress(val);
    const nextLat = typeof s.lat === 'number' ? s.lat : null;
    const nextLon = typeof s.lon === 'number' ? s.lon : null;
    setLat(nextLat);
    setLon(nextLon);
    setLocalError(null);
    onAddressPreviewChange?.(val, { lat: nextLat, lon: nextLon });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = address.trim();
    if (trimmed.length < 4) {
      setLocalError('Укажите город, улицу и дом.');
      return;
    }
    setLocalError(null);
    await onSubmit({
      address: trimmed,
      entrance: entrance.trim(),
      apartment: apartment.trim(),
      intercom: intercom.trim(),
      floor: floor.trim(),
      comment: comment.trim(),
      lat,
      lon,
    });
  };

  const displayError = error || localError;
  const modalRadius = Math.min(28, Math.max(16, palette.radiusPx + 4));

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/55 p-3 backdrop-blur-xs sm:p-5"
      onClick={handleRequestClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-[480px] overflow-hidden shadow-2xl"
        style={{
          backgroundColor: palette.surface,
          color: palette.text,
          border: `1px solid ${palette.border}`,
          borderRadius: `${modalRadius}px`,
          fontFamily: palette.bodyFont,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between gap-3 px-5 py-4"
          style={{ borderBottom: `1px solid ${palette.border}` }}
        >
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
              style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
            >
              <MapPointWaveIcon size={18} />
            </span>
            <h3
              className="text-base font-bold"
              style={{ color: palette.heading, fontFamily: palette.headingFont }}
            >
              {title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="flex h-8 w-8 items-center justify-center rounded-full transition-opacity hover:opacity-80"
            style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
          >
            <CloseMarkIcon size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 p-5">
          <div>
            <label className="mb-1 block text-xs font-semibold" style={{ color: palette.muted }}>
              Город, улица и дом *
            </label>
            <AddressAutocompleteInput
              value={address}
              onChange={(val) => {
                setAddress(val);
                setLat(null);
                setLon(null);
                onAddressPreviewChange?.(val, { lat: null, lon: null });
              }}
              onSelectSuggestion={handleSelectSuggestion}
              palette={palette}
              required
              autoFocus
            />
          </div>

          {/* Delivery Zone Status (compact, non-intrusive) */}
          {address.trim().length >= 4 && deliveryCheck && !checkingAddress && (
            <div
              className="rounded-xl px-3 py-2 text-xs font-medium"
              style={{
                backgroundColor: deliveryCheck.outOfZone
                  ? `color-mix(in srgb, ${palette.danger} 12%, transparent)`
                  : palette.accentSoft,
                color: deliveryCheck.outOfZone ? palette.danger : palette.accent,
              }}
            >
              {deliveryCheck.outOfZone
                ? 'Адрес вне зоны доставки — его можно сохранить, но доставка по нему недоступна.'
                : `${deliveryCheck.resolvedBranchName || 'Зона доставки определена'} · ~${deliveryCheck.etaMinutes || 35} мин`}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-[11px] font-medium" style={{ color: palette.muted }}>
                Подъезд
              </label>
              <input
                type="text"
                value={entrance}
                onChange={(e) => setEntrance(e.target.value)}
                placeholder="1"
                className="sf-input h-10 w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: palette.inputBg,
                  border: `1px solid ${palette.border}`,
                  color: palette.inputText,
                }}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium" style={{ color: palette.muted }}>
                Кв. / офис
              </label>
              <input
                type="text"
                value={apartment}
                onChange={(e) => setApartment(e.target.value)}
                placeholder="42"
                className="sf-input h-10 w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: palette.inputBg,
                  border: `1px solid ${palette.border}`,
                  color: palette.inputText,
                }}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium" style={{ color: palette.muted }}>
                Домофон
              </label>
              <input
                type="text"
                value={intercom}
                onChange={(e) => setIntercom(e.target.value)}
                placeholder="42К"
                className="sf-input h-10 w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: palette.inputBg,
                  border: `1px solid ${palette.border}`,
                  color: palette.inputText,
                }}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium" style={{ color: palette.muted }}>
                Этаж
              </label>
              <input
                type="text"
                value={floor}
                onChange={(e) => setFloor(e.target.value)}
                placeholder="5"
                className="sf-input h-10 w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: palette.inputBg,
                  border: `1px solid ${palette.border}`,
                  color: palette.inputText,
                }}
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium" style={{ color: palette.muted }}>
              Комментарий курьеру
            </label>
            <input
              type="text"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Код калитки, не звонить в дверь…"
              className="sf-input h-10 w-full rounded-xl px-3 text-xs outline-none"
              style={{
                backgroundColor: palette.inputBg,
                border: `1px solid ${palette.border}`,
                color: palette.inputText,
              }}
            />
          </div>

          {displayError && (
            <div
              className="flex items-start gap-2 rounded-xl px-3 py-2 text-xs font-medium"
              style={{
                backgroundColor: `color-mix(in srgb, ${palette.danger} 12%, transparent)`,
                color: palette.danger,
              }}
            >
              <DangerTriangleIcon size={15} className="mt-0.5 shrink-0" />
              <span>{displayError}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-full px-4 text-xs font-semibold"
              style={{
                backgroundColor: palette.surfaceMuted,
                color: palette.heading,
              }}
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-10 rounded-full px-5 text-xs font-bold shadow-sm transition-transform active:scale-[0.98] disabled:opacity-50"
              style={{ backgroundColor: palette.accent, color: palette.accentText }}
            >
              {saving ? 'Сохраняем…' : submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
