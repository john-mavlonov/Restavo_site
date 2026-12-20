import type { DomainModuleDefinition } from '../../core/moduleRegistry.ts';
import { registerPaymentsRoutes } from './routes.ts';

export const paymentsModule: DomainModuleDefinition = {
  id: 'payments',
  name: 'Платежи и эквайринг (ЮKassa / Т-Банк)',
  owner: 'billing-payments',
  version: '1.0.0',
  routePrefixes: [
    '/api/public/payments',
    '/api/webhooks/yookassa',
    '/api/webhooks/tbank',
    '/api/admin/payments',
    '/api/admin/orders/:id/refunds',
  ],
  mount: registerPaymentsRoutes,
};
