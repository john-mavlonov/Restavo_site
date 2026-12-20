import React, { useEffect, useState } from 'react';
import { AppIcon } from '../icons/AppIcon';
import { dismissToast, subscribeToasts, type ToastItem } from '../../utils/toastBus';

export function ToastViewport() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => subscribeToasts(setToasts), []);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-label="Уведомления"
      className="pointer-events-none fixed inset-x-3 top-3 z-[600] flex flex-col items-center gap-2 sm:inset-x-auto sm:right-5 sm:top-[76px] sm:items-end"
    >
      {toasts.map((toast) => {
        const iconColor =
          toast.tone === 'success'
            ? '#10B981'
            : toast.tone === 'warning'
              ? '#F59E0B'
              : toast.tone === 'error'
                ? '#EF4444'
                : '#3B82F6';

        const iconName =
          toast.tone === 'success'
            ? 'check'
            : toast.tone === 'error'
              ? 'error'
              : toast.tone === 'warning'
                ? 'warning'
                : 'info';

        return (
          <div
            key={toast.id}
            role="status"
            className="pointer-events-auto flex w-full max-w-[360px] items-start gap-2.5 rounded-2xl border border-black/10 bg-white/95 px-3.5 py-3 text-[#18181B] shadow-[0_12px_36px_-10px_rgba(0,0,0,0.22)] backdrop-blur-md transition-all dark:border-white/10 dark:bg-[#1B1F26]/95 dark:text-[#F4F4F5]"
          >
            <AppIcon name={iconName} size={16} className="mt-0.5 shrink-0" style={{ color: iconColor }} />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold leading-snug">{toast.title}</div>
              {toast.message && (
                <div className="mt-0.5 text-[12px] leading-snug opacity-75">{toast.message}</div>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Закрыть уведомление"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg opacity-55 transition-opacity hover:opacity-100"
            >
              <AppIcon name="closeMark" size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
