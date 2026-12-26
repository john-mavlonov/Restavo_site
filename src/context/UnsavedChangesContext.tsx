import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

interface DirtyEntry {
  id: string;
  label: string;
}

interface PendingConfirm {
  labels: string[];
  onProceed: () => void;
}

interface UnsavedChangesContextValue {
  hasUnsavedChanges: boolean;
  dirtyLabels: string[];
  setDirtyState: (id: string, isDirty: boolean, label: string) => void;
  clearAllDirty: () => void;
  /** Guard an in-app navigation or modal close. Runs `action` immediately if clean, or opens confirm modal if dirty. */
  confirmIfDirty: (action: () => void, scopeIds?: string[]) => void;
  /** Bypass browser beforeunload prompt once (e.g. automatic reload after 1-click update). */
  allowNextUnload: () => void;
}

const UnsavedChangesContext = createContext<UnsavedChangesContextValue | null>(null);

export function UnsavedChangesProvider({ children }: { children: React.ReactNode }) {
  const [entries, setEntries] = useState<Record<string, DirtyEntry>>({});
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const bypassUnloadRef = useRef(false);

  const setDirtyState = useCallback((id: string, isDirty: boolean, label: string) => {
    setEntries((prev) => {
      const existing = prev[id];
      if (isDirty) {
        if (existing && existing.label === label) return prev;
        return { ...prev, [id]: { id, label } };
      }
      if (!existing) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const clearAllDirty = useCallback(() => {
    setEntries({});
  }, []);

  const allowNextUnload = useCallback(() => {
    bypassUnloadRef.current = true;
    setEntries({});
  }, []);

  const dirtyList = useMemo(() => Object.values(entries), [entries]);
  const hasUnsavedChanges = dirtyList.length > 0;
  const dirtyLabels = useMemo(() => dirtyList.map((e) => e.label), [dirtyList]);

  // Browser-level guard for F5 / tab close / external navigation
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (bypassUnloadRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  const confirmIfDirty = useCallback(
    (action: () => void, scopeIds?: string[]) => {
      const relevant = scopeIds
        ? dirtyList.filter((entry) => scopeIds.includes(entry.id))
        : dirtyList;
      if (relevant.length === 0) {
        action();
        return;
      }
      setPendingConfirm({
        labels: relevant.map((e) => e.label),
        onProceed: () => {
          setEntries((prev) => {
            if (!scopeIds) return {};
            const next = { ...prev };
            for (const id of scopeIds) delete next[id];
            return next;
          });
          setPendingConfirm(null);
          action();
        },
      });
    },
    [dirtyList],
  );

  const value = useMemo<UnsavedChangesContextValue>(
    () => ({
      hasUnsavedChanges,
      dirtyLabels,
      setDirtyState,
      clearAllDirty,
      confirmIfDirty,
      allowNextUnload,
    }),
    [hasUnsavedChanges, dirtyLabels, setDirtyState, clearAllDirty, confirmIfDirty, allowNextUnload],
  );

  return (
    <UnsavedChangesContext.Provider value={value}>
      {children}
      {pendingConfirm && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.45)', backdropFilter: 'blur(4px)' }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="unsaved-guard-title"
        >
          <div
            className="w-full max-w-md rounded-2xl border p-5 shadow-2xl"
            style={{
              backgroundColor: 'var(--restavo-surface, var(--sf-surface, #ffffff))',
              borderColor: 'var(--restavo-border, var(--sf-border, #e5e7eb))',
              color: 'var(--restavo-text, var(--sf-text, #111827))',
            }}
          >
            <div className="flex items-start gap-3">
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-base font-bold"
                style={{
                  backgroundColor: 'rgba(245, 158, 11, 0.14)',
                  color: '#d97706',
                }}
              >
                !
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  id="unsaved-guard-title"
                  className="text-base font-semibold leading-snug"
                  style={{ color: 'var(--restavo-heading, var(--sf-heading, #111827))' }}
                >
                  Есть несохранённые изменения
                </h3>
                <p
                  className="mt-1.5 text-sm leading-relaxed"
                  style={{ color: 'var(--restavo-muted, var(--sf-muted, #6b7280))' }}
                >
                  Если перейти сейчас, несохранённые данные будут потеряны:
                </p>
                <ul className="mt-2 space-y-1">
                  {pendingConfirm.labels.map((lbl, i) => (
                    <li
                      key={`${lbl}-${i}`}
                      className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium"
                      style={{
                        backgroundColor: 'var(--restavo-section, var(--sf-surface-2, #f3f4f6))',
                        color: 'var(--restavo-heading, var(--sf-heading, #111827))',
                      }}
                    >
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                      <span className="truncate">{lbl}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="rounded-xl border px-4 py-2 text-sm font-medium transition hover:opacity-90"
                style={{
                  borderColor: 'var(--restavo-border, var(--sf-border, #e5e7eb))',
                  backgroundColor: 'var(--restavo-surface, var(--sf-surface, #ffffff))',
                  color: 'var(--restavo-heading, var(--sf-heading, #111827))',
                }}
              >
                Остаться
              </button>
              <button
                type="button"
                onClick={pendingConfirm.onProceed}
                className="rounded-xl px-4 py-2 text-sm font-semibold text-white transition hover:opacity-90"
                style={{ backgroundColor: '#dc2626' }}
              >
                Выйти без сохранения
              </button>
            </div>
          </div>
        </div>
      )}
    </UnsavedChangesContext.Provider>
  );
}

export function useUnsavedChangesContext(): UnsavedChangesContextValue {
  const ctx = useContext(UnsavedChangesContext);
  if (!ctx) {
    return {
      hasUnsavedChanges: false,
      dirtyLabels: [],
      setDirtyState: () => {},
      clearAllDirty: () => {},
      confirmIfDirty: (action) => action(),
      allowNextUnload: () => {},
    };
  }
  return ctx;
}

/**
 * Registers a form/editor as having unsaved changes.
 * Automatically unregisters on unmount or when `isDirty` becomes false.
 */
export function useUnsavedChanges(id: string, isDirty: boolean, label: string): void {
  const { setDirtyState } = useUnsavedChangesContext();

  useEffect(() => {
    setDirtyState(id, isDirty, label);
    return () => {
      setDirtyState(id, false, label);
    };
  }, [id, isDirty, label, setDirtyState]);
}
