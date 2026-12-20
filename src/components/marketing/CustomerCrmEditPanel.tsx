import React, { useEffect, useState } from 'react';
import { Switch } from '@mantine/core';
import { apiV1 } from '../../api/client';
import { AppIcon } from '../icons/AppIcon';
import type { Customer } from '../../types/domain';

interface CustomerCrmEditPanelProps {
  customer: Customer;
  onUpdated: () => Promise<void>;
  notifySuccess: (title: string, message?: string) => void;
  notifyInfo: (title: string, message?: string) => void;
}

export function CustomerCrmEditPanel({
  customer,
  onUpdated,
  notifySuccess,
  notifyInfo,
}: CustomerCrmEditPanelProps) {
  const [name, setName] = useState(customer.name);
  const [email, setEmail] = useState(customer.email ?? '');
  const [operatorNote, setOperatorNote] = useState(customer.operatorNote ?? '');
  const [tags, setTags] = useState<string[]>(customer.tags ?? []);
  const [newTag, setNewTag] = useState('');
  const [blacklisted, setBlacklisted] = useState(Boolean(customer.blacklisted));
  const [blacklistReason, setBlacklistReason] = useState(customer.blacklistReason ?? '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(customer.name);
    setEmail(customer.email ?? '');
    setOperatorNote(customer.operatorNote ?? '');
    setTags(customer.tags ?? []);
    setNewTag('');
    setBlacklisted(Boolean(customer.blacklisted));
    setBlacklistReason(customer.blacklistReason ?? '');
  }, [customer]);

  const handleAddTag = () => {
    const clean = newTag.trim();
    if (!clean || tags.includes(clean) || tags.length >= 20) return;
    setTags([...tags, clean]);
    setNewTag('');
  };

  const handleRemoveTag = (tag: string) => {
    setTags(tags.filter((t) => t !== tag));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await apiV1.updateCustomerCrmAdmin(customer.id, {
        name: name.trim() || customer.name,
        email: email.trim(),
        operatorNote: operatorNote.trim(),
        tags,
        blacklisted,
        blacklistReason: blacklisted ? blacklistReason.trim() : '',
      });
      await onUpdated();
      notifySuccess('CRM-профиль гостя обновлён', customer.name);
    } catch (err) {
      notifyInfo('Не удалось обновить карточку', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="restavo-section-bg space-y-3 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
          CRM 360° — теги, заметка и статус
        </span>
        <span className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
          {customer.birthday ? `ДР: ${customer.birthday}` : 'ДР не указан'} ·{' '}
          {customer.marketingOptIn === false ? 'Рассылки выкл.' : 'Рассылки вкл.'}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Имя гостя"
          aria-label="Имя гостя"
          className="h-9 rounded-lg px-2.5 text-xs outline-none focus-visible:ring-2"
          style={{
            backgroundColor: 'var(--restavo-surface)',
            border: '1px solid var(--restavo-border)',
            color: 'var(--restavo-heading)',
          }}
        />
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Email гостя"
          aria-label="Email гостя"
          className="h-9 rounded-lg px-2.5 text-xs outline-none focus-visible:ring-2"
          style={{
            backgroundColor: 'var(--restavo-surface)',
            border: '1px solid var(--restavo-border)',
            color: 'var(--restavo-heading)',
          }}
        />
      </div>

      {/* Tags */}
      <div className="space-y-1.5">
        <div className="flex gap-2">
          <input
            type="text"
            value={newTag}
            onChange={(e) => setNewTag(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddTag();
              }
            }}
            placeholder="Добавить тег (например, VIP-корпоратив, без лука)"
            className="h-8 flex-1 rounded-lg px-2.5 text-xs outline-none focus-visible:ring-2"
            style={{
              backgroundColor: 'var(--restavo-surface)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          />
          <button
            type="button"
            onClick={handleAddTag}
            className="h-8 cursor-pointer whitespace-nowrap shrink-0 rounded-lg px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2"
            style={{
              backgroundColor: 'var(--restavo-surface)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            + Тег
          </button>
        </div>
        {tags.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
            {tags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => handleRemoveTag(tag)}
                title="Нажмите, чтобы удалить тег"
                aria-label={`Удалить тег ${tag}`}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-medium transition-opacity hover:opacity-75 focus-visible:outline-none focus-visible:ring-2"
                style={{
                  backgroundColor: 'var(--restavo-surface)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                <span>#{tag}</span>
                <span style={{ color: 'var(--restavo-muted)' }}>×</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Operator Note */}
      <textarea
        rows={2}
        value={operatorNote}
        onChange={(e) => setOperatorNote(e.target.value)}
        placeholder="Заметка оператора (предпочтения, аллергии, особенности доставки)"
        className="w-full rounded-lg p-2.5 text-xs outline-none focus-visible:ring-2"
        style={{
          backgroundColor: 'var(--restavo-surface)',
          border: '1px solid var(--restavo-border)',
          color: 'var(--restavo-heading)',
        }}
      />

      {/* Saved Addresses Summary */}
      {customer.savedAddresses.length > 0 && (
        <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
          Адреса: <span style={{ color: 'var(--restavo-text)' }}>{customer.savedAddresses.slice(0, 2).join(' · ')}</span>
        </div>
      )}

      {/* Blacklist Control */}
      <div className="space-y-2 border-t pt-2.5" style={{ borderColor: 'var(--restavo-border)' }}>
        <Switch
          checked={blacklisted}
          onChange={(e) => setBlacklisted(e.currentTarget.checked)}
          color="red"
          label="В чёрном списке (ограничить рефералы и промо)"
          size="xs"
        />
        {blacklisted && (
          <input
            type="text"
            value={blacklistReason}
            onChange={(e) => setBlacklistReason(e.target.value)}
            placeholder="Причина добавления в чёрный список"
            className="h-8 w-full rounded-lg px-2.5 text-xs outline-none focus-visible:ring-2"
            style={{
              backgroundColor: 'var(--restavo-surface)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          />
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2"
          style={{
            backgroundColor: 'var(--restavo-accent)',
            color: 'var(--restavo-accent-contrast)',
          }}
        >
          <AppIcon name="save" size={13} />
          {saving ? 'Сохраняем…' : 'Сохранить CRM-профиль'}
        </button>

        <button
          type="button"
          disabled={saving}
          onClick={async () => {
            if (!window.confirm('Анонимизировать персональные данные клиента по 152-ФЗ? Имя, телефон, адреса и заметки будут удалены, но финансовая история заказов сохранится.')) {
              return;
            }
            setSaving(true);
            try {
              await apiV1.anonymizeCustomer(customer.id);
              notifySuccess('Профиль анонимизирован', 'ПДн удалены, история заказов сохранена');
              await onUpdated();
            } catch (err) {
              notifyInfo('Ошибка анонимизации', err instanceof Error ? err.message : 'Повторите попытку позже');
            } finally {
              setSaving(false);
            }
          }}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-2.5 text-xs font-medium transition-opacity hover:opacity-85 disabled:opacity-50"
          style={{
            backgroundColor: 'var(--restavo-surface)',
            border: '1px solid var(--restavo-border)',
            color: '#DC2626',
          }}
        >
          <AppIcon name="delete" size={13} />
          Анонимизировать (152-ФЗ)
        </button>
      </div>
    </div>
  );
}
