import React, { useEffect, useMemo, useState } from 'react';
import { AppIcon } from '../icons/AppIcon';
import { dismissToast, subscribeToasts, type ToastItem } from '../../utils/toastBus';
import { usePlatform } from '../../context/PlatformContext';
import { resolveStorefrontPalette } from '../storefront/storefrontTheme';

export function ToastViewport() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const { appRoute, storefrontConfig } = usePlatform();

  useEffect(() => subscribeToasts(setToasts), []);

  const sfPalette = useMemo(() => {
    if (appRoute !== 'storefront') return null;
    let isDark = storefrontConfig.themeSettings?.defaultMode === 'dark';
    try {
      const saved = window.localStorage.getItem('restavo_sf_mode_v1');
      if (saved === 'dark') isDark = true;
      else if (saved === 'light') isDark = false;
    } catch {
      // ignore
    }
    return resolveStorefrontPalette(storefrontConfig, isDark);
  }, [appRoute, storefrontConfig]);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-label="Уведомления"
      className={
        sfPalette
          ? 'pointer-events-none fixed inset-x-3 top-4 z-[600] flex flex-col items-center gap-2 sm:inset-x-auto sm:right-5 sm:top-5 sm:items-end'
          : 'pointer-events-none fixed inset-x-3 top-3 z-[600] flex flex-col items-center gap-2 sm:inset-x-auto sm:right-5 sm:top-[76px] sm:items-end'
      }
    >
      {toasts.map((toast) => {
        const iconColor =
          toast.tone === 'success'
            ? '#10B981'
            : toast.tone === 'warning'
              ? '#F59E0B'
              : toast.tone === 'error'
                ? '#EF4444'
                : sfPalette
                  ? sfPalette.accent
                  : 'var(--restavo-accent, #4F46E5)';

        const iconBg =
          toast.tone === 'success'
            ? 'rgba(16, 185, 129, 0.14)'
            : toast.tone === 'warning'
              ? 'rgba(245, 158, 11, 0.14)'
              : toast.tone === 'error'
                ? 'rgba(239, 68, 68, 0.14)'
                : sfPalette
                  ? sfPalette.accentSoft
                  : 'var(--restavo-accent-soft, rgba(79, 70, 229, 0.12))';

        const iconName =
          toast.tone === 'success'
            ? 'check'
            : toast.tone === 'error'
              ? 'error'
              : toast.tone === 'warning'
                ? 'warning'
                : 'info';

        const cardStyle: React.CSSProperties = sfPalette
          ? {
              backgroundColor: sfPalette.surface,
              borderColor: sfPalette.border,
              color: sfPalette.text,
              borderRadius: `${Math.min(20, Math.max(12, sfPalette.radiusPx))}px`,
              boxShadow: sfPalette.isDark
                ? '0 14px 36px -10px rgba(0,0,0,0.65)'
                : '0 14px 36px -12px rgba(15,23,42,0.18)',
            }
          : {
              backgroundColor: 'var(--restavo-surface, #ffffff)',
              borderColor: 'var(--restavo-border, rgba(0,0,0,0.1))',
              color: 'var(--restavo-heading, #18181B)',
              borderRadius: '16px',
              boxShadow: '0 12px 36px -10px rgba(0,0,0,0.2)',
            };

        return (
          <div
            key={toast.id}
            role="status"
            className="pointer-events-auto flex w-full max-w-[360px] items-start gap-2.5 border px-3.5 py-3 backdrop-blur-md transition-all"
            style={cardStyle}
          >
            <span
              className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl"
              style={{ backgroundColor: iconBg, color: iconColor }}
            >
              <AppIcon name={iconName} size={15} />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="text-[13px] font-semibold leading-snug">{toast.title}</div>
              {toast.message && (
                <div
                  className="mt-0.5 text-[12px] leading-snug"
                  style={{ color: sfPalette ? sfPalette.muted : 'var(--restavo-muted, #6B7280)' }}
                >
                  {toast.message}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Закрыть уведомление"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg opacity-55 transition-opacity hover:opacity-100"
              style={{ color: sfPalette ? sfPalette.muted : 'var(--restavo-muted, #6B7280)' }}
            >
              <AppIcon name="closeMark" size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
