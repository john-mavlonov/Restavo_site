import type { DomainModuleDefinition } from '../../core/moduleRegistry.ts';
import { registerStorefrontRoutes } from './routes.ts';

export const storefrontModule: DomainModuleDefinition = {
  id: 'storefront',
  name: 'Витрина, отзывы, воронка и настройки бренда',
  owner: 'storefront-experience',
  version: '1.0.0',
  routePrefixes: [
    '/api/public/storefront',
    '/api/public/templates',
    '/api/public/events',
    '/api/public/funnel',
    '/api/public/reviews',
    '/api/admin/storefront',
    '/api/admin/templates',
    '/api/admin/settings',
    '/api/admin/reviews',
    '/api/admin/quality',
  ],
  mount: registerStorefrontRoutes,
};
