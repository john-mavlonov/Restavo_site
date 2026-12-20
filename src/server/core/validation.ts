import type { Request, Response } from 'express';
import { z } from 'zod';
import type { ApiFieldError, PaginatedResponse } from '../../types/domain.ts';
import { sendApiError } from './apiErrors.ts';

function formatZodIssueMessage(issue: z.core.$ZodIssue): string {
  const msg = issue.message;
  if (msg && /[А-Яа-яЁё]/.test(msg)) {
    return msg;
  }
  switch (issue.code) {
    case 'invalid_type':
      return 'Некорректный тип значения поля.';
    case 'invalid_value':
      return 'Указано недопустимое значение. Проверьте список разрешённых вариантов.';
    case 'too_small':
      return 'Значение меньше допустимого минимума.';
    case 'too_big':
      return 'Значение превышает допустимый максимум.';
    case 'invalid_format':
      return 'Неверный формат значения поля.';
    case 'unrecognized_keys':
      return 'Переданы неизвестные поля в запросе.';
    default:
      return msg || 'Некорректное значение поля.';
  }
}

export function zodErrorToFieldErrors(error: z.ZodError): ApiFieldError[] {
  return error.issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.map(String).join('.') : 'body',
    code: String(issue.code),
    message: formatZodIssueMessage(issue),
  }));
}

export function parseZodOrRespond<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  input: unknown,
  req: Request,
  res: Response,
  summaryMessage = 'Ошибка валидации входных данных. Проверьте выделенные поля.',
): { ok: true; data: z.infer<TSchema> } | { ok: false } {
  const parsed = schema.safeParse(input);
  if (parsed.success) {
    return { ok: true, data: parsed.data };
  }
  const fieldErrors = zodErrorToFieldErrors(parsed.error);
  sendApiError(req, res, {
    status: 422,
    code: 'VALIDATION_ERROR',
    category: 'validation',
    message: summaryMessage,
    fieldErrors,
  });
  return { ok: false };
}

export const PaginationQuerySchema = z.object({
  page: z.coerce
    .number()
    .int('Номер страницы должен быть целым числом.')
    .min(1, 'Номер страницы не может быть меньше 1.')
    .max(10_000, 'Слишком большой номер страницы.')
    .default(1),
  pageSize: z.coerce
    .number()
    .int('Размер страницы должен быть целым числом.')
    .min(1, 'Размер страницы не может быть меньше 1.')
    .max(100, 'Максимальный размер страницы — 100 записей.')
    .default(20),
  sort: z.string().trim().max(48).optional(),
  order: z.enum(['asc', 'desc']).default('desc'),
  q: z.string().trim().max(120).optional(),
});

export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

export function paginateAndSort<T>(
  items: T[],
  query: PaginationQuery,
  sorters: Record<string, (a: T, b: T) => number>,
  defaultSortKey?: string,
): PaginatedResponse<T> {
  const sortKey = query.sort && Object.prototype.hasOwnProperty.call(sorters, query.sort)
    ? query.sort
    : defaultSortKey;

  const sorted = [...items];
  if (sortKey && sorters[sortKey]) {
    const compare = sorters[sortKey];
    const dir = query.order === 'asc' ? 1 : -1;
    sorted.sort((a, b) => compare(a, b) * dir);
  }

  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
  const safePage = Math.min(query.page, totalPages);
  const offset = (safePage - 1) * query.pageSize;
  const pageItems = sorted.slice(offset, offset + query.pageSize);

  return {
    items: pageItems,
    meta: {
      page: safePage,
      pageSize: query.pageSize,
      total,
      totalPages,
      sort: sortKey,
      order: query.order,
    },
  };
}
