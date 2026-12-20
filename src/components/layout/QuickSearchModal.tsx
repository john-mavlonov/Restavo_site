import React, { useMemo, useState } from 'react';
import { Modal } from '@mantine/core';
import { AppIcon } from '../icons/AppIcon';
import { usePlatform } from '../../context/PlatformContext';
import type { NavSectionId } from '../../types/domain';

interface SearchResultItem {
  id: string;
  group: string;
  title: string;
  meta: string;
  action: () => void;
}

const NAV_COMMANDS: { id: NavSectionId; title: string; meta: string; saOnly?: boolean }[] = [
  { id: 'dashboard', title: 'Дашборд и ключевые метрики', meta: 'Обзор' },
  { id: 'orders', title: 'Веб-доска заказов (Канбан и архив)', meta: 'Операции' },
  { id: 'reservations', title: 'Бронирование столиков и настройки', meta: 'Бронирование столиков' },
  { id: 'products', title: 'Товары, инлайн-цены и стоп-лист', meta: 'Каталог' },
  { id: 'categories', title: 'Категории и расписание видимости', meta: 'Каталог' },
  { id: 'modifiers', title: 'Конструктор модификаторов', meta: 'Меню' },
  { id: 'marketing', title: 'Акции, бонусы, RFM и рассылки', meta: 'Рост' },
  { id: 'analytics', title: 'Аналитика, SLA, воронка и ABC', meta: 'Рост' },
  { id: 'design', title: 'Дизайн сайта: стиль, темы и иконки', meta: 'Дизайн сайта' },
  { id: 'pages', title: 'Текстовые страницы сайта (CMS)', meta: 'Филиалы и контент' },
  { id: 'branches', title: 'Филиалы и полигоны зон доставки', meta: 'Филиалы и контент' },
  { id: 'team', title: 'Команда и права операторов', meta: 'Управление' },
  { id: 'settings', title: 'Настройки бренда и палитры админки', meta: 'Управление' },
  { id: 'superadmin', title: 'Контур Супер-админа (SSO, Vault, ключи, диагностика)', meta: 'RESTAVO SA', saOnly: true },
];

export function QuickSearchModal() {
  const {
    quickSearchOpen,
    setQuickSearchOpen,
    effectiveRole,
    setActiveSection,
    products,
    orders,
    branches,
    setSelectedBranchId,
    setStorefrontOpen,
  } = usePlatform();
  const [query, setQuery] = useState('');

  const results = useMemo<SearchResultItem[]>(() => {
    const q = query.trim().toLowerCase();
    const list: SearchResultItem[] = [];

    for (const cmd of NAV_COMMANDS) {
      if (cmd.saOnly && effectiveRole !== 'SUPER_ADMIN') continue;
      if (effectiveRole === 'BRANCH_MANAGER' && !['dashboard', 'orders', 'products'].includes(cmd.id)) continue;
      if (!q || cmd.title.toLowerCase().includes(q) || cmd.meta.toLowerCase().includes(q)) {
        list.push({
          id: `nav-${cmd.id}`,
          group: 'Разделы',
          title: cmd.title,
          meta: cmd.meta,
          action: () => {
            setActiveSection(cmd.id);
            setQuickSearchOpen(false);
          },
        });
      }
    }

    if (!q || 'витрина открыть сайт'.includes(q)) {
      list.push({
        id: 'act-storefront',
        group: 'Действия',
        title: 'Открыть интерактивную витрину гостя',
        meta: 'Предпросмотр',
        action: () => {
          setQuickSearchOpen(false);
          setStorefrontOpen(true);
        },
      });
    }

    for (const order of orders.slice(0, 8)) {
      const text = `${order.orderNumber} ${order.customerName} ${order.customerPhone}`.toLowerCase();
      if (q && text.includes(q)) {
        list.push({
          id: `ord-${order.id}`,
          group: 'Заказы',
          title: `${order.orderNumber} · ${order.customerName}`,
          meta: `${order.total.toLocaleString('ru-RU')} ₽ · ${order.status}`,
          action: () => {
            setActiveSection('orders');
            setQuickSearchOpen(false);
          },
        });
      }
    }

    for (const product of products) {
      if (q && product.name.toLowerCase().includes(q)) {
        list.push({
          id: `prod-${product.id}`,
          group: 'Меню',
          title: product.name,
          meta: `${product.price} ₽ · ${product.inStock ? 'В наличии' : 'Стоп-лист'}`,
          action: () => {
            setActiveSection('products');
            setQuickSearchOpen(false);
          },
        });
      }
    }

    for (const branch of branches) {
      if (q && `${branch.name} ${branch.address}`.toLowerCase().includes(q)) {
        list.push({
          id: `br-${branch.id}`,
          group: 'Филиалы',
          title: branch.name,
          meta: branch.address,
          action: () => {
            setSelectedBranchId(branch.id);
            setActiveSection('branches');
            setQuickSearchOpen(false);
          },
        });
      }
    }

    return list.slice(0, 12);
  }, [query, effectiveRole, orders, products, branches, setActiveSection, setQuickSearchOpen, setSelectedBranchId, setStorefrontOpen]);

  return (
    <Modal
      opened={quickSearchOpen}
      onClose={() => setQuickSearchOpen(false)}
      title="Быстрый переход и поиск"
      size="lg"
      radius="lg"
    >
      <div className="space-y-3">
        <div
          className="flex items-center gap-2.5 rounded-xl px-3 py-2"
          style={{
            backgroundColor: 'var(--restavo-section)',
            border: '1px solid var(--restavo-border)',
          }}
        >
          <AppIcon name="search" size={16} style={{ color: 'var(--restavo-muted)' }} />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск по разделам, номеру заказа, блюду или филиалу..."
            aria-label="Поиск по админ-панели"
            className="w-full bg-transparent text-sm outline-none"
            style={{ color: 'var(--restavo-heading)' }}
          />
        </div>

        <div className="max-h-[340px] divide-y overflow-y-auto" style={{ borderColor: 'var(--restavo-border)' }}>
          {results.length === 0 ? (
            <div className="py-8 text-center text-sm" style={{ color: 'var(--restavo-muted)' }}>
              Ничего не найдено по запросу «{query}»
            </div>
          ) : (
            results.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={item.action}
                className="flex w-full items-center justify-between gap-3 px-2 py-2.5 text-left transition-colors hover:opacity-80"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium" style={{ color: 'var(--restavo-heading)' }}>
                    {item.title}
                  </div>
                  <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    {item.group} · {item.meta}
                  </div>
                </div>
                <span className="shrink-0 text-xs font-medium" style={{ color: 'var(--restavo-accent)' }}>
                  Открыть
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
}
