import { useCallback, useEffect, useRef, useState } from 'react';

const STORAGE_PREFIX = 'restavo_tab_v1:';

interface UsePersistedTabOptions<T extends string> {
  /** Unique storage key (e.g. 'marketing_tab') */
  storageKey: string;
  /** Query param name in URL (e.g. 'tab', 'sub', 'mode') */
  queryParam?: string;
  /** Default tab if neither URL nor sessionStorage has a valid value */
  defaultValue: T;
  /** Optional whitelist of valid values */
  allowedValues?: readonly T[];
}

function isAllowed<T extends string>(value: string | null, allowed?: readonly T[]): value is T {
  if (!value) return false;
  if (!allowed || allowed.length === 0) return true;
  return (allowed as readonly string[]).includes(value);
}

/**
 * Persists an active tab/sub-tab across page reloads (F5) using URL query params
 * + sessionStorage fallback, without creating noisy browser history entries.
 */
export function usePersistedTab<T extends string>({
  storageKey,
  queryParam,
  defaultValue,
  allowedValues,
}: UsePersistedTabOptions<T>): [T, (next: T | ((prev: T) => T)) => void] {
  const allowedRef = useRef(allowedValues);
  allowedRef.current = allowedValues;

  const [value, setValueState] = useState<T>(() => {
    if (typeof window === 'undefined') return defaultValue;
    try {
      if (queryParam) {
        const params = new URLSearchParams(window.location.search);
        const fromUrl = params.get(queryParam);
        if (isAllowed<T>(fromUrl, allowedValues)) {
          return fromUrl;
        }
      }
      const fromStorage = window.sessionStorage.getItem(`${STORAGE_PREFIX}${storageKey}`);
      if (isAllowed<T>(fromStorage, allowedValues)) {
        return fromStorage;
      }
    } catch {
      // ignore storage/URL errors
    }
    return defaultValue;
  });

  // Sync current value into URL query param & sessionStorage on mount and change
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.setItem(`${STORAGE_PREFIX}${storageKey}`, value);
      if (queryParam) {
        const url = new URL(window.location.href);
        if (url.searchParams.get(queryParam) !== value) {
          url.searchParams.set(queryParam, value);
          window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
        }
      }
    } catch {
      // ignore
    }
  }, [storageKey, queryParam, value]);

  const setValue = useCallback((next: T | ((prev: T) => T)) => {
    setValueState((prev) => {
      const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      if (allowedRef.current && !isAllowed<T>(resolved, allowedRef.current)) {
        return prev;
      }
      return resolved;
    });
  }, []);

  return [value, setValue];
}
