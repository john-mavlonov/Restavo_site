import React, { useState } from 'react';
import { Modal } from '@mantine/core';
import { AppIcon } from '../icons/AppIcon';
import { useOnlineStatus, usePWAInstall } from '../../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  brandName: string;
  primaryColor: string;
  variant?: 'header' | 'footer';
  cardBg?: string;
  border?: string;
  textColor?: string;
  mutedColor?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  brandName,
  primaryColor,
  variant = 'header',
  cardBg = '#FFFFFF',
  border = 'rgba(15,23,42,0.09)',
  textColor = '#0F172A',
  mutedColor = '#64748B',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Automatically suppress when already running in standalone installed PWA mode
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  // In header, render directly when native prompt is ready or on iOS; in footer, always offer install/guide
  if (variant === 'header' && !isInstallable && !isIOS) {
    return null;
  }

  return (
    <>
      {variant === 'footer' ? (
        <button
          type="button"
          onClick={handleClick}
          className="inline-flex items-center gap-1.5 text-left text-xs font-medium transition-opacity hover:underline"
          style={{ color: mutedColor }}
        >
          <AppIcon name="smartphone" size={12} style={{ color: primaryColor }} />
          <span>Установить приложение на телефон</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold whitespace-nowrap transition-opacity hover:opacity-90"
          style={{
            backgroundColor: isInstallable ? primaryColor : cardBg,
            color: isInstallable ? '#FFFFFF' : textColor,
            border: isInstallable ? 'none' : `1px solid ${border}`,
          }}
        >
          <AppIcon name="download" size={13} />
          <span>Установить</span>
        </button>
      )}

      <Modal
        opened={showGuide}
        onClose={() => setShowGuide(false)}
        title={`Установить «${brandName}» как приложение`}
        size="sm"
        centered
      >
        <div className="space-y-3 text-xs leading-relaxed" style={{ color: 'var(--restavo-text)' }}>
          <p>
            Установите витрину на главный экран — она будет открываться мгновенно без адресной строки браузера и сохранять меню при слабой сети.
          </p>
          {isIOS ? (
            <ol className="space-y-2 rounded-xl p-3" style={{ backgroundColor: 'var(--restavo-section)' }}>
              <li>1. Нажмите кнопку <strong>«Поделиться»</strong> в нижней панели Safari.</li>
              <li>2. Пролистайте меню и выберите <strong>«На экран „Домой“»</strong>.</li>
              <li>3. Нажмите <strong>«Добавить»</strong> в правом верхнем углу.</li>
            </ol>
          ) : (
            <ol className="space-y-2 rounded-xl p-3" style={{ backgroundColor: 'var(--restavo-section)' }}>
              <li>1. Откройте меню браузера (три точки или иконка установки в адресной строке).</li>
              <li>2. Выберите <strong>«Установить приложение»</strong> или <strong>«Добавить на главный экран»</strong>.</li>
            </ol>
          )}
          <button
            type="button"
            onClick={() => setShowGuide(false)}
            className="h-10 w-full rounded-xl text-xs font-semibold text-white"
            style={{ backgroundColor: primaryColor }}
          >
            Понятно
          </button>
        </div>
      </Modal>
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 left-4 z-50 flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold text-white shadow-lg lg:bottom-4"
      style={{ backgroundColor: '#D97706' }}
    >
      <AppIcon name="wifiOff" size={14} />
      <span>Нет сети — показана сохранённая версия меню</span>
    </div>
  );
};
