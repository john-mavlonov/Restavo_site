export type ToastTone = 'success' | 'info' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  title: string;
  message?: string;
  tone: ToastTone;
  durationMs: number;
}

type ToastListener = (items: ToastItem[]) => void;

let currentToasts: ToastItem[] = [];
const listeners = new Set<ToastListener>();
const timers = new Map<string, number>();

function emit() {
  for (const fn of listeners) {
    fn(currentToasts);
  }
}

export function subscribeToasts(listener: ToastListener): () => void {
  listeners.add(listener);
  listener(currentToasts);
  return () => {
    listeners.delete(listener);
  };
}

export function dismissToast(id: string): void {
  const timer = timers.get(id);
  if (timer) {
    window.clearTimeout(timer);
    timers.delete(id);
  }
  currentToasts = currentToasts.filter((t) => t.id !== id);
  emit();
}

export function pushToast(input: {
  title: string;
  message?: string;
  tone?: ToastTone;
  durationMs?: number;
}): string {
  const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const durationMs = input.durationMs ?? 3200;
  const item: ToastItem = {
    id,
    title: input.title,
    message: input.message,
    tone: input.tone ?? 'info',
    durationMs,
  };

  // Cap at 3 simultaneous toasts so screen never gets flooded
  currentToasts = [item, ...currentToasts].slice(0, 3);
  emit();

  if (typeof window !== 'undefined' && durationMs > 0) {
    const timer = window.setTimeout(() => {
      dismissToast(id);
    }, durationMs);
    timers.set(id, timer);
  }

  return id;
}

export function notifySuccess(title: string, message?: string): string {
  return pushToast({ title, message, tone: 'success' });
}

export function notifyError(title: string, message?: string): string {
  return pushToast({ title, message, tone: 'error', durationMs: 4500 });
}

export function notifyInfo(title: string, message?: string): string {
  return pushToast({ title, message, tone: 'info' });
}
