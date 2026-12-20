/**
 * Centralized Russian locale formatters (ARC-138).
 * Interface language is Russian-only; all monetary and numeric values use tabular RU formatting.
 */

export function formatRub(amount: number, showZero = true): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  if (!showZero && safe === 0) return '0 ₽';
  return `${safe.toLocaleString('ru-RU')} ₽`;
}

export function formatNumberRu(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('ru-RU');
}

export function formatPercentRu(value: number, fractionDigits = 0): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `${safe.toLocaleString('ru-RU', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  })}%`;
}

export function formatDateRu(input: string | Date): string {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return String(input ?? '');
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function formatDateTimeRu(input: string | Date): string {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return String(input ?? '');
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
