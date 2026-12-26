const ACTIVE_UPDATE_STORAGE_KEY = 'restavo_active_update_v1';
const MAX_ACTIVE_UPDATE_AGE_MS = 15 * 60 * 1000;
export const ACTIVE_UPDATE_EVENT = 'restavo:active-update-changed';

export interface ActiveUpdateState {
  targetTag: string;
  startedAt: number;
}

export function readActiveUpdate(): ActiveUpdateState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_UPDATE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveUpdateState>;
    if (!parsed.targetTag || typeof parsed.startedAt !== 'number') return null;
    if (Date.now() - parsed.startedAt > MAX_ACTIVE_UPDATE_AGE_MS) {
      window.sessionStorage.removeItem(ACTIVE_UPDATE_STORAGE_KEY);
      return null;
    }
    return { targetTag: parsed.targetTag, startedAt: parsed.startedAt };
  } catch {
    return null;
  }
}

export function writeActiveUpdate(targetTag: string): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: ActiveUpdateState = { targetTag, startedAt: Date.now() };
    window.sessionStorage.setItem(ACTIVE_UPDATE_STORAGE_KEY, JSON.stringify(payload));
    window.dispatchEvent(new CustomEvent(ACTIVE_UPDATE_EVENT, { detail: payload }));
  } catch {
    // ignore
  }
}

export function clearActiveUpdate(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(ACTIVE_UPDATE_STORAGE_KEY);
    window.dispatchEvent(new CustomEvent(ACTIVE_UPDATE_EVENT, { detail: null }));
  } catch {
    // ignore
  }
}
