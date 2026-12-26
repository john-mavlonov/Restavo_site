import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type {
  IconAreaId,
  IconBundleEntry,
  IconBundleResponse,
  IconSectionId,
  IconSemanticId,
  IconSystemConfig,
} from '../types/icons';
import { DEFAULT_ICON_SYSTEM_CONFIG } from '../icons/libraryRegistry';
import { getBuiltinFallbackSvg } from '../icons/builtinFallbacks';

interface IconContextValue {
  config: IconSystemConfig;
  bundle: IconBundleResponse | null;
  ready: boolean;
  resolveEntry: (
    name: IconSemanticId,
    area?: IconAreaId,
    section?: IconSectionId,
  ) => IconBundleEntry;
  refreshBundle: () => Promise<void>;
  applyBundle: (nextBundle: IconBundleResponse) => void;
}

interface IconScopeValue {
  area?: IconAreaId;
  section?: IconSectionId;
}

const IconContext = createContext<IconContextValue | null>(null);
const IconScopeContext = createContext<IconScopeValue>({});

const ICON_BUNDLE_CACHE_KEY = 'restavo_icon_bundle_cache_v1';

function readInitialIconBundle(): IconBundleResponse | null {
  if (typeof window === 'undefined') return null;
  const ssr = (window as unknown as { __RESTAVO_BOOTSTRAP__?: { iconBundle?: IconBundleResponse } })
    .__RESTAVO_BOOTSTRAP__?.iconBundle;
  if (ssr && ssr.resolved && typeof ssr.resolved === 'object') {
    return ssr;
  }
  try {
    const raw = window.localStorage.getItem(ICON_BUNDLE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as IconBundleResponse;
    if (parsed && parsed.resolved && typeof parsed.resolved === 'object') {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCachedIconBundle(data: IconBundleResponse): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ICON_BUNDLE_CACHE_KEY, JSON.stringify(data));
  } catch {
    // ignore quota errors
  }
}

// Shared client-side memory cache & in-flight deduplication so multiple mounts never duplicate requests
let sharedBundleCache: IconBundleResponse | null = readInitialIconBundle();
let sharedBundlePromise: Promise<IconBundleResponse> | null = null;

async function fetchPublicIconBundle(force = false): Promise<IconBundleResponse> {
  if (!force && sharedBundleCache) return sharedBundleCache;
  if (!force && sharedBundlePromise) return sharedBundlePromise;

  const p = fetch('/api/public/icons/bundle', {
    headers: { Accept: 'application/json' },
  })
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as IconBundleResponse;
      sharedBundleCache = data;
      writeCachedIconBundle(data);
      return data;
    })
    .finally(() => {
      sharedBundlePromise = null;
    });

  sharedBundlePromise = p;
  return p;
}

interface IconProviderProps {
  children: React.ReactNode;
  /** Optional isolated bundle override for Admin Live Preview (never touches global cache or SSE). */
  previewBundle?: IconBundleResponse | null;
  /** Optional default area scope for all children inside this provider */
  defaultArea?: IconAreaId;
}

export function IconProvider({ children, previewBundle, defaultArea }: IconProviderProps) {
  const isPreview = previewBundle !== undefined;
  const [bundle, setBundle] = useState<IconBundleResponse | null>(() =>
    isPreview ? previewBundle ?? null : sharedBundleCache,
  );
  const [ready, setReady] = useState<boolean>(() => Boolean(isPreview ? previewBundle : sharedBundleCache));
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (isPreview) {
      if (previewBundle) {
        setBundle(previewBundle);
        setReady(true);
      }
      return;
    }

    let cancelled = false;
    // Always revalidate in background (force=true if already seeded from cache/SSR) so admin edits reflect cleanly
    void fetchPublicIconBundle(Boolean(sharedBundleCache))
      .then((data) => {
        if (!cancelled && mountedRef.current) {
          setBundle(data);
          setReady(true);
        }
      })
      .catch(() => {
        if (!cancelled && mountedRef.current) setReady(true);
      });

    return () => {
      cancelled = true;
    };
  }, [isPreview, previewBundle]);

  const refreshBundle = useCallback(async () => {
    if (isPreview) return;
    try {
      const fresh = await fetchPublicIconBundle(true);
      if (mountedRef.current) {
        // Atomic swap: only replace state once fresh bundle is completely downloaded (zero flash!)
        setBundle(fresh);
        setReady(true);
      }
    } catch {
      // Keep current cached bundle intact on transient error
    }
  }, [isPreview]);

  const applyBundle = useCallback(
    (nextBundle: IconBundleResponse) => {
      if (!isPreview) {
        sharedBundleCache = nextBundle;
        writeCachedIconBundle(nextBundle);
      }
      setBundle(nextBundle);
      setReady(true);
    },
    [isPreview],
  );

  // Live zero-reload updates via lightweight public SSE stream (only on root provider, not preview)
  useEffect(() => {
    if (isPreview || typeof window === 'undefined' || typeof EventSource === 'undefined') {
      return;
    }
    let es: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      try {
        es = new EventSource('/api/public/events');
        es.addEventListener('icons:updated', () => {
          void refreshBundle();
        });
        es.addEventListener('storefront:updated', () => {
          window.dispatchEvent(new CustomEvent('restavo:storefront-updated'));
        });
        es.onerror = () => {
          es?.close();
          es = null;
          if (!closed) {
            reconnectTimer = window.setTimeout(connect, 8000);
          }
        };
      } catch {
        // Ignore unsupported SSE environment
      }
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      es?.close();
    };
  }, [isPreview, refreshBundle]);

  const config = bundle?.config ?? DEFAULT_ICON_SYSTEM_CONFIG;

  const resolveEntry = useCallback(
    (name: IconSemanticId, area?: IconAreaId, section?: IconSectionId): IconBundleEntry => {
      if (bundle) {
        // Priority: section -> area -> default
        if (section) {
          const secHit = bundle.resolved[`section:${section}::${name}`];
          if (secHit) return secHit;
        }
        if (area) {
          const areaHit = bundle.resolved[`area:${area}::${name}`];
          if (areaHit) return areaHit;
        }
        const defHit = bundle.resolved[`default::${name}`];
        if (defHit) return defHit;
      }

      return {
        source: 'fallback',
        resolvedKey: `fallback:${name}`,
        svgData: getBuiltinFallbackSvg(name),
        supportsStrokeWidth: true,
        appliedLevel: 'builtinFallback',
      };
    },
    [bundle],
  );

  const ctxValue = useMemo<IconContextValue>(
    () => ({
      config,
      bundle,
      ready,
      resolveEntry,
      refreshBundle,
      applyBundle,
    }),
    [config, bundle, ready, resolveEntry, refreshBundle, applyBundle],
  );

  const content = defaultArea ? (
    <IconScope area={defaultArea}>{children}</IconScope>
  ) : (
    children
  );

  return <IconContext.Provider value={ctxValue}>{content}</IconContext.Provider>;
}

export function IconScope({
  area,
  section,
  children,
}: {
  area?: IconAreaId;
  section?: IconSectionId;
  children: React.ReactNode;
}) {
  const parent = useContext(IconScopeContext);
  const value = useMemo<IconScopeValue>(
    () => ({
      area: area ?? parent.area,
      section: section ?? parent.section,
    }),
    [area, section, parent.area, parent.section],
  );
  return <IconScopeContext.Provider value={value}>{children}</IconScopeContext.Provider>;
}

export function useIconSystem(): IconContextValue {
  const ctx = useContext(IconContext);
  if (!ctx) {
    return {
      config: DEFAULT_ICON_SYSTEM_CONFIG,
      bundle: null,
      ready: false,
      resolveEntry: (name) => ({
        source: 'fallback',
        resolvedKey: `fallback:${name}`,
        svgData: getBuiltinFallbackSvg(name),
        supportsStrokeWidth: true,
        appliedLevel: 'builtinFallback',
      }),
      refreshBundle: async () => {},
      applyBundle: () => {},
    };
  }
  return ctx;
}

export function useIconScope(): IconScopeValue {
  return useContext(IconScopeContext);
}
