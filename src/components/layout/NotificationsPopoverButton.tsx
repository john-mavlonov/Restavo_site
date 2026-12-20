import React, { useCallback, useEffect, useState } from 'react';
import { Popover } from '@mantine/core';
import { AppIcon } from '../icons/AppIcon';
import { apiV1 } from '../../api/client';
import type { NavSectionId } from '../../types/domain';

interface OperationalNotificationItem {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  category: string;
  title: string;
  message: string;
  targetSection: string;
  acknowledged: boolean;
}

interface NotificationsPopoverButtonProps {
  onNavigateSection: (section: NavSectionId) => void;
}

export function NotificationsPopoverButton({ onNavigateSection }: NotificationsPopoverButtonProps) {
  const [opened, setOpened] = useState(false);
  const [items, setItems] = useState<OperationalNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiV1.getOperationalNotifications();
      setItems(res.items);
      setUnreadCount(res.unreadCount);
    } catch {
      // Keep previous list on transient failure
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadNotifications();
    const timer = window.setInterval(() => void loadNotifications(), 60_000);
    return () => window.clearInterval(timer);
  }, [loadNotifications]);

  const handleAckAll = async () => {
    const unreadIds = items.filter((i) => !i.acknowledged).map((i) => i.id);
    if (unreadIds.length === 0) return;
    try {
      await apiV1.acknowledgeOperationalNotifications(unreadIds);
      setItems((prev) => prev.map((i) => ({ ...i, acknowledged: true })));
      setUnreadCount(0);
    } catch {
      // Ignore transient error
    }
  };

  return (
    <Popover opened={opened} onChange={setOpened} position="bottom-end" width={360} shadow="md" radius="lg">
      <Popover.Target>
        <button
          type="button"
          onClick={() => {
            const next = !opened;
            setOpened(next);
            if (next) void loadNotifications();
          }}
          aria-label="Центр операционных уведомлений"
          className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors"
          style={{
            backgroundColor: 'var(--restavo-section)',
            border: '1px solid var(--restavo-border)',
            color: 'var(--restavo-heading)',
          }}
        >
          <AppIcon name="notification" size={16} />
          {unreadCount > 0 && (
            <span
              className="font-mono-tabular absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold"
              style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
            >
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>
      </Popover.Target>

      <Popover.Dropdown
        style={{
          backgroundColor: 'var(--restavo-surface)',
          border: '1px solid var(--restavo-border)',
          padding: 0,
        }}
      >
        <div
          className="flex items-center justify-between px-4 py-3"
          style={{ borderBottom: '1px solid var(--restavo-border)' }}
        >
          <div>
            <div className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Операционные уведомления
            </div>
            <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              SLA, паузы филиалов, стоп-лист, воркер и отзывы
            </div>
          </div>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void handleAckAll()}
              className="text-[11px] font-semibold"
              style={{ color: 'var(--restavo-accent)' }}
            >
              Прочитать все
            </button>
          )}
        </div>

        <div className="max-h-[360px] overflow-y-auto divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
          {loading && items.length === 0 ? (
            <div className="py-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Загрузка…
            </div>
          ) : items.length === 0 ? (
            <div className="py-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Операционных проблем не обнаружено — всё работает штатно.
            </div>
          ) : (
            items.map((item) => {
              const dotColor =
                item.severity === 'critical'
                  ? '#DC2626'
                  : item.severity === 'warning'
                    ? '#D97706'
                    : 'var(--restavo-accent)';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onNavigateSection(item.targetSection as NavSectionId);
                    setOpened(false);
                  }}
                  className="flex w-full items-start gap-2.5 px-4 py-3 text-left transition-colors hover:opacity-90"
                  style={{
                    backgroundColor: item.acknowledged ? 'transparent' : 'var(--restavo-section)',
                  }}
                >
                  <span
                    className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: dotColor }}
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {item.title}
                      </span>
                      <span className="shrink-0 text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                        {item.category}
                      </span>
                    </div>
                    <p className="text-[11px] leading-snug" style={{ color: 'var(--restavo-muted)' }}>
                      {item.message}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </Popover.Dropdown>
    </Popover>
  );
}
