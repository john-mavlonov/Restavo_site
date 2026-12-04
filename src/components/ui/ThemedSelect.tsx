import React from 'react';
import { Select, type ComboboxData } from '@mantine/core';
import { AltArrowDownIcon } from '../icons/SolarIcons';

export interface ThemedSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface ThemedSelectProps {
  id?: string;
  label?: string;
  ariaLabel?: string;
  'aria-label'?: string;
  placeholder?: string;
  value: string | null;
  onChange: (value: string) => void;
  options?: ThemedSelectOption[];
  data?: ComboboxData;
  variant?: 'admin' | 'storefront';
  size?: 'xs' | 'sm' | 'md';
  searchable?: boolean;
  disabled?: boolean;
  allowDeselect?: boolean;
  className?: string;
  radius?: number | string;
  leftSection?: React.ReactNode;
  withinPortal?: boolean;
}

/**
 * Unified modern Mantine Select dropdown with crisp Solar Linear chevron,
 * guaranteed horizontal padding (immune to Tailwind Preflight reset),
 * smooth popover transitions, and full theme token synchronization
 * for both Storefront (--sf-*) and Admin (--restavo-*) contexts.
 */
export function ThemedSelect({
  id,
  label,
  ariaLabel,
  'aria-label': ariaLabelAttr,
  placeholder,
  value,
  onChange,
  options,
  data,
  variant = 'admin',
  size = 'sm',
  searchable = false,
  disabled = false,
  allowDeselect = false,
  className,
  radius,
  leftSection,
  withinPortal = true,
}: ThemedSelectProps) {
  const isStorefront = variant === 'storefront';

  const inputBg = isStorefront
    ? 'var(--sf-input-bg, var(--sf-surface-muted, var(--sf-surface)))'
    : 'var(--restavo-section)';
  const dropdownBg = isStorefront ? 'var(--sf-surface)' : 'var(--restavo-surface)';
  const borderCol = isStorefront ? 'var(--sf-border)' : 'var(--restavo-border)';
  const textCol = isStorefront ? 'var(--sf-input-text, var(--sf-heading))' : 'var(--restavo-heading)';
  const mutedCol = isStorefront ? 'var(--sf-muted)' : 'var(--restavo-muted)';
  const accentCol = isStorefront ? 'var(--sf-accent)' : 'var(--restavo-accent)';
  const radiusVal = radius ?? (isStorefront ? 'var(--sf-radius-sm, 12px)' : 12);

  const heightMap = {
    xs: 34,
    sm: 38,
    md: 42,
  };
  const fontSizeMap = {
    xs: '12px',
    sm: '13px',
    md: '13.5px',
  };

  const mantineData: ComboboxData =
    data ??
    (options ?? []).map((opt) => ({
      value: opt.value,
      label: opt.label,
      disabled: opt.disabled,
    }));

  const leftPad = leftSection ? 38 : 14;
  const rightPad = 36;

  return (
    <Select
      id={id}
      label={label}
      aria-label={ariaLabelAttr ?? ariaLabel}
      placeholder={placeholder}
      data={mantineData}
      value={value}
      onChange={(next) => {
        if (next !== null) onChange(next);
      }}
      allowDeselect={allowDeselect}
      searchable={searchable}
      disabled={disabled}
      checkIconPosition="right"
      leftSection={leftSection}
      leftSectionWidth={leftSection ? 38 : undefined}
      rightSectionWidth={34}
      rightSection={
        <AltArrowDownIcon
          size={15}
          style={{ color: mutedCol, pointerEvents: 'none' }}
        />
      }
      comboboxProps={{
        withinPortal,
        zIndex: 1300,
        shadow: 'lg',
        transitionProps: { transition: 'pop-top-left', duration: 150 },
        offset: 6,
      }}
      className={className}
      styles={{
        label: {
          color: mutedCol,
          fontSize: '11.5px',
          fontWeight: 600,
          marginBottom: '5px',
        },
        input: {
          minHeight: heightMap[size],
          height: heightMap[size],
          paddingLeft: `${leftPad}px`,
          paddingRight: `${rightPad}px`,
          backgroundColor: inputBg,
          borderColor: borderCol,
          color: textCol,
          fontSize: fontSizeMap[size],
          fontWeight: 500,
          borderRadius: typeof radiusVal === 'number' ? `${radiusVal}px` : radiusVal,
          textOverflow: 'ellipsis',
          overflow: 'hidden',
          whiteSpace: 'nowrap',
          transition: 'border-color 150ms ease, box-shadow 150ms ease',
        },
        dropdown: {
          backgroundColor: dropdownBg,
          borderColor: borderCol,
          borderRadius: '14px',
          padding: '6px',
          boxShadow: '0 14px 36px -8px rgba(0,0,0,0.22)',
        },
        option: {
          color: textCol,
          borderRadius: '10px',
          fontSize: fontSizeMap[size],
          fontWeight: 500,
          padding: '8px 10px',
          transition: 'background-color 120ms ease',
        },
        groupLabel: {
          color: mutedCol,
          fontSize: '10.5px',
          fontWeight: 700,
          textTransform: 'uppercase',
          letterSpacing: '0.06em',
        },
        section: {
          color: accentCol,
        },
      }}
    />
  );
}
