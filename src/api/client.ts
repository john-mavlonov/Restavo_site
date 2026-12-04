import type { UserRole } from '../types/domain';

export interface AuthUserSession {
  userId: string;
  email: string;
  name: string;
  role: UserRole;
  branchIds: string[];
  authMethod: 'password' | 'passcode' | 'ed25519_sso';
}

// Keep Bearer token strictly in JavaScript memory (never localStorage or sessionStorage)
let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T>(
  url: string,
  options: RequestInit & { auth?: boolean } = {},
): Promise<T> {
  const { auth = false, headers, ...rest } = options;
  const mergedHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(headers as Record<string, string> | undefined),
  };

  if (auth && inMemoryToken) {
    mergedHeaders.Authorization = `Bearer ${inMemoryToken}`;
  }

  const response = await fetch(url, {
    ...rest,
    headers: mergedHeaders,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const errMsg =
      typeof data?.error === 'string' && data.error
        ? data.error
        : `Ошибка сервера (${response.status})`;
    throw new ApiError(errMsg, response.status);
  }

  return data as T;
}
