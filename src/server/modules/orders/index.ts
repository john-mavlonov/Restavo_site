import type { DomainModuleDefinition } from '../../core/moduleRegistry.ts';
import { registerOrdersRoutes } from './routes.ts';

export const ordersModule: DomainModuleDefinition = {
  id: 'orders',
  name: 'Заказы, чекаут и SSE-поток кухни',
  owner: 'orders-fulfillment',
  version: '1.0.0',
  routePrefixes: [
    '/api/public/orders',
    '/api/admin/orders',
    '/api/admin/kds',
    '/api/admin/shifts',
    '/api/orders/stream',
    '/api/admin/sse-ticket',
  ],
  mount: registerOrdersRoutes,
};
