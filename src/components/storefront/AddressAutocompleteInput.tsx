import React, { useEffect, useRef, useState } from 'react';
import { Combobox, Loader, TextInput, useCombobox } from '@mantine/core';
import { apiRequest } from '../../api/client';
import type { AddressSuggestion } from '../../types/domain';
import type { StorefrontPalette } from './storefrontTypes';
import { CloseMarkIcon, MapPointWaveIcon, Routing2Icon } from '../icons/SolarIcons';

interface AddressAutocompleteInputProps {
  value: string;
  onChange: (value: string) => void;
  onSelectSuggestion: (suggestion: AddressSuggestion) => void;
  palette: StorefrontPalette;
  placeholder?: string;
  required?: boolean;
  label?: string;
  autoFocus?: boolean;
  zoneName?: string;
  etaMinutes?: string;
  deliveryFeeFormatted?: string;
  outOfZone?: boolean;
}

export function AddressAutocompleteInput({
  value,
  onChange,
  onSelectSuggestion,
  palette,
  placeholder = 'Улица, дом, квартира (например: ул. Марата, 24)',
  required,
  label,
  autoFocus,
}: AddressAutocompleteInputProps) {
  const combobox = useCombobox({
    onDropdownClose: () => combobox.resetSelectedOption(),
  });

  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [focused, setFocused] = useState(false);
  const skipNextFetchRef = useRef(false);

  useEffect(() => {
    const query = value.trim();
    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false;
      return;
    }
    if (!focused || query.length < 2) {
      setSuggestions([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiRequest<{ suggestions: AddressSuggestion[] }>(
          '/api/public/address/suggest',
          {
            method: 'POST',
            body: JSON.stringify({ query, count: 6 }),
          },
        );
        if (!cancelled) {
          setSuggestions(res.suggestions ?? []);
          if ((res.suggestions ?? []).length > 0) {
            combobox.openDropdown();
          }
        }
      } catch {
        if (!cancelled) setSuggestions([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 240);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [value, focused]);

  const handleOptionSubmit = (val: string) => {
    const matched = suggestions.find((s) => s.value === val);
    skipNextFetchRef.current = true;
    if (matched) {
      onSelectSuggestion(matched);
    } else {
      onChange(val);
    }
    combobox.closeDropdown();
  };

  const nativeInput = (
    <Combobox
      store={combobox}
      withinPortal
      zIndex={1300}
      onOptionSubmit={handleOptionSubmit}
      transitionProps={{ duration: 150, transition: 'pop-top-left' }}
    >
      <Combobox.Target>
        <TextInput
          label={label}
          required={required}
          autoFocus={autoFocus}
          value={value}
          onChange={(event) => {
            onChange(event.currentTarget.value);
            combobox.openDropdown();
            combobox.updateSelectedOptionIndex();
          }}
          onFocus={() => {
            setFocused(true);
            if (suggestions.length > 0) combobox.openDropdown();
          }}
          onBlur={() => {
            setFocused(false);
            combobox.closeDropdown();
          }}
          placeholder={placeholder}
          leftSectionWidth={40}
          rightSectionWidth={38}
          leftSection={
            <MapPointWaveIcon
              size={17}
              style={{ color: palette.accent, pointerEvents: 'none' }}
            />
          }
          rightSection={
            loading ? (
              <Loader size={14} color={palette.accent} />
            ) : value ? (
              <button
                type="button"
                aria-label="Очистить адрес"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange('');
                  setSuggestions([]);
                  combobox.closeDropdown();
                }}
                className="flex h-6 w-6 items-center justify-center rounded-full opacity-70 transition-opacity hover:opacity-100"
                style={{ color: palette.muted }}
              >
                <CloseMarkIcon size={14} />
              </button>
            ) : null
          }
          classNames={{ input: 'sf-input' }}
          styles={{
            label: {
              color: palette.muted,
              fontSize: 12,
              fontWeight: 600,
              marginBottom: 6,
            },
            input: {
              backgroundColor: palette.inputBg,
              color: palette.inputText,
              borderColor: palette.border,
              borderRadius: Math.min(14, Math.max(10, palette.radiusPx - 2)),
              height: 42,
              paddingLeft: 42,
              paddingRight: 38,
              fontSize: 13.5,
              fontWeight: 500,
              textOverflow: 'ellipsis',
            },
          }}
        />
      </Combobox.Target>

      <Combobox.Dropdown
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: 16,
          padding: 6,
          boxShadow: palette.isDark
            ? '0 18px 40px rgba(0,0,0,0.52)'
            : '0 14px 36px rgba(15,23,42,0.14)',
        }}
      >
        <Combobox.Options mah={240} style={{ overflowY: 'auto' }}>
          {suggestions.length === 0 ? (
            <Combobox.Empty>
              <span className="text-xs" style={{ color: palette.muted }}>
                {loading ? 'Ищем адреса…' : 'Введите улицу и номер дома для подсказок'}
              </span>
            </Combobox.Empty>
          ) : (
            suggestions.map((item) => (
              <Combobox.Option
                key={`${item.value}-${item.lat ?? 'x'}-${item.lon ?? 'y'}`}
                value={item.value}
                style={{
                  borderRadius: 12,
                  padding: '9px 11px',
                  color: palette.heading,
                }}
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-semibold" style={{ color: palette.heading }}>
                      {item.value}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px]" style={{ color: palette.muted }}>
                      {item.city && <span>{item.city}</span>}
                      {item.lat !== null && item.lon !== null && (
                        <>
                          {item.city && <span>·</span>}
                          <span className="inline-flex items-center gap-0.5" style={{ color: palette.accent }}>
                            <Routing2Icon size={12} />
                            автозона
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </Combobox.Option>
            ))
          )}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );

  return nativeInput;
}
