import React, { useEffect, useState } from 'react';

export interface NumericInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'type' | 'value' | 'onChange' | 'min' | 'max' | 'step'
  > {
  value: number | string | null | undefined;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onValueChange?: (val: number | undefined) => void;
  min?: number | string;
  max?: number | string;
  step?: number | string;
  allowDecimal?: boolean;
  allowNegative?: boolean;
  allowEmpty?: boolean;
  fallbackValue?: number;
}

function toDisplayString(val: number | string | null | undefined): string {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'number' && !Number.isFinite(val)) return '';
  return String(val);
}

/**
 * Clean numeric input without browser ▲/▼ spinners, mouse-wheel accidents, or sticky leading zeros.
 * Keeps a string draft while focused so Ctrl+A -> Delete works naturally and never produces "011231".
 */
export function NumericInput({
  value,
  onChange,
  onValueChange,
  onFocus,
  onBlur,
  min,
  max,
  step,
  allowDecimal,
  allowNegative,
  allowEmpty = false,
  fallbackValue,
  placeholder,
  ...rest
}: NumericInputProps) {
  const minNum = min !== undefined && min !== '' ? Number(min) : undefined;
  const maxNum = max !== undefined && max !== '' ? Number(max) : undefined;
  const stepNum = step !== undefined && step !== '' && step !== 'any' ? Number(step) : undefined;
  const isDecimal =
    allowDecimal ?? (step === 'any' || (stepNum !== undefined && Number.isFinite(stepNum) && !Number.isInteger(stepNum)));
  const isNegativeAllowed = allowNegative ?? (minNum !== undefined && Number.isFinite(minNum) && minNum < 0);

  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState<string>(() => toDisplayString(value));

  useEffect(() => {
    if (!focused) {
      setDraft(toDisplayString(value));
    }
  }, [value, focused]);

  const emitSyntheticChange = (
    rawEvent: React.ChangeEvent<HTMLInputElement>,
    sanitized: string,
  ) => {
    if (onChange) {
      const target = rawEvent.target;
      const clonedTarget = Object.create(target, {
        value: { value: sanitized, enumerable: true },
      });
      const syntheticEvent = {
        ...rawEvent,
        target: clonedTarget,
        currentTarget: clonedTarget,
      } as React.ChangeEvent<HTMLInputElement>;
      onChange(syntheticEvent);
    }
    if (onValueChange) {
      if (sanitized === '' || sanitized === '-' || sanitized === '.' || sanitized === '-.') {
        onValueChange(undefined);
      } else {
        const parsed = Number(sanitized);
        if (Number.isFinite(parsed)) onValueChange(parsed);
      }
    }
  };

  const sanitizeInput = (raw: string): string => {
    // Normalize comma to dot for decimal entry
    let str = isDecimal ? raw.replace(/,/g, '.') : raw;

    // Strip disallowed characters
    const allowedPattern = isDecimal
      ? isNegativeAllowed
        ? /[^0-9.-]/g
        : /[^0-9.]/g
      : isNegativeAllowed
        ? /[^0-9-]/g
        : /[^0-9]/g;
    str = str.replace(allowedPattern, '');

    // Keep only a single leading minus
    if (isNegativeAllowed && str.includes('-')) {
      const hasLeadingMinus = str.startsWith('-');
      str = (hasLeadingMinus ? '-' : '') + str.replace(/-/g, '');
    }

    // Keep only the first decimal dot
    if (isDecimal && str.includes('.')) {
      const firstDot = str.indexOf('.');
      str = str.slice(0, firstDot + 1) + str.slice(firstDot + 1).replace(/\./g, '');
    }

    // Strip unnecessary leading zeros (e.g. "05" -> "5", "-05" -> "-5"), while keeping "0" and "0.5"
    if (str.startsWith('0') && str.length > 1 && str[1] !== '.') {
      str = str.replace(/^0+(?=\d)/, '');
    } else if (str.startsWith('-0') && str.length > 2 && str[2] !== '.') {
      str = '-' + str.slice(1).replace(/^0+(?=\d)/, '');
    }

    return str;
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const sanitized = sanitizeInput(e.target.value);
    setDraft(sanitized);
    emitSyntheticChange(e, sanitized);
  };

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    setFocused(true);
    setDraft(toDisplayString(value));
    onFocus?.(e);
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    setFocused(false);
    const trimmed = draft.trim();

    if (trimmed === '' || trimmed === '-' || trimmed === '.' || trimmed === '-.') {
      if (allowEmpty) {
        setDraft('');
        if (onValueChange) onValueChange(undefined);
      } else {
        const nextNum =
          fallbackValue ?? (minNum !== undefined && Number.isFinite(minNum) && minNum > 0 ? minNum : 0);
        const nextStr = String(nextNum);
        setDraft(nextStr);
        if (onValueChange) onValueChange(nextNum);
        if (onChange) {
          const fakeEvent = {
            ...e,
            target: Object.create(e.target, { value: { value: nextStr, enumerable: true } }),
            currentTarget: Object.create(e.currentTarget, { value: { value: nextStr, enumerable: true } }),
          } as unknown as React.ChangeEvent<HTMLInputElement>;
          onChange(fakeEvent);
        }
      }
    } else {
      let num = Number(trimmed);
      if (Number.isFinite(num)) {
        if (minNum !== undefined && Number.isFinite(minNum) && num < minNum) num = minNum;
        if (maxNum !== undefined && Number.isFinite(maxNum) && num > maxNum) num = maxNum;
        const normalized = String(num);
        setDraft(normalized);
        if (normalized !== trimmed) {
          if (onValueChange) onValueChange(num);
          if (onChange) {
            const fakeEvent = {
              ...e,
              target: Object.create(e.target, { value: { value: normalized, enumerable: true } }),
              currentTarget: Object.create(e.currentTarget, { value: { value: normalized, enumerable: true } }),
            } as unknown as React.ChangeEvent<HTMLInputElement>;
            onChange(fakeEvent);
          }
        }
      }
    }

    onBlur?.(e);
  };

  return (
    <input
      {...rest}
      type="text"
      inputMode={isDecimal ? 'decimal' : 'numeric'}
      value={focused ? draft : toDisplayString(value)}
      placeholder={placeholder ?? (allowEmpty ? '' : '0')}
      onChange={handleChange}
      onFocus={handleFocus}
      onBlur={handleBlur}
    />
  );
}
