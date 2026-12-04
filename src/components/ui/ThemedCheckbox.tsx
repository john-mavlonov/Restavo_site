import React from 'react';

export interface ThemedCheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: React.ReactNode;
  description?: string;
  disabled?: boolean;
  variant?: 'admin' | 'storefront';
  size?: 'sm' | 'md';
  className?: string;
  id?: string;
}

/**
 * Modern, accessible, theme-aware checkbox used site-wide across Admin (--restavo-*)
 * and Storefront (--sf-*), replacing all native browser <input type="checkbox"> controls.
 */
export function ThemedCheckbox({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  variant = 'admin',
  size = 'sm',
  className = '',
  id,
}: ThemedCheckboxProps) {
  const isStorefront = variant === 'storefront';
  const accent = isStorefront ? 'var(--sf-accent)' : 'var(--restavo-accent)';
  const accentText = isStorefront ? 'var(--sf-accent-text, #FFFFFF)' : 'var(--restavo-accent-contrast, #FFFFFF)';
  const surface = isStorefront ? 'var(--sf-input-bg, var(--sf-surface-muted))' : 'var(--restavo-surface)';
  const border = isStorefront ? 'var(--sf-border)' : 'var(--restavo-border)';
  const labelColor = isStorefront ? 'var(--sf-heading)' : 'var(--restavo-heading)';
  const descColor = isStorefront ? 'var(--sf-muted)' : 'var(--restavo-muted)';

  const boxSize = size === 'md' ? 20 : 18;

  return (
    <label
      htmlFor={id}
      className={`group inline-flex select-none items-start gap-2.5 ${
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
      } ${className}`}
    >
      <span className="relative mt-0.5 flex shrink-0 items-center justify-center">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="peer sr-only"
        />
        <span
          className="flex items-center justify-center rounded-[6px] border transition-all duration-150 peer-focus-visible:ring-2 peer-focus-visible:ring-offset-1"
          style={{
            width: boxSize,
            height: boxSize,
            backgroundColor: checked ? accent : surface,
            borderColor: checked ? accent : border,
            color: accentText,
            boxShadow: checked
              ? `0 2px 8px color-mix(in srgb, ${accent} 32%, transparent)`
              : 'inset 0 1px 1px rgba(0,0,0,0.03)',
          }}
        >
          <svg
            width={size === 'md' ? 13 : 11}
            height={size === 'md' ? 13 : 11}
            viewBox="0 0 14 14"
            fill="none"
            className={`transition-all duration-150 ${checked ? 'scale-100 opacity-100' : 'scale-50 opacity-0'}`}
            aria-hidden="true"
          >
            <path
              d="M2.5 7.4 5.5 10.4 11.5 3.6"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </span>

      {(label || description) && (
        <span className="min-w-0 flex-1 leading-snug">
          {label && (
            <span
              className={`block font-medium ${size === 'md' ? 'text-[13.5px]' : 'text-[13px]'}`}
              style={{ color: labelColor }}
            >
              {label}
            </span>
          )}
          {description && (
            <span className="mt-0.5 block text-[11.5px]" style={{ color: descColor }}>
              {description}
            </span>
          )}
        </span>
      )}
    </label>
  );
}
