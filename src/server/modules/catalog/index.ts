import type { DomainModuleDefinition } from '../../core/moduleRegistry.ts';
import { registerCatalogRoutes } from './routes.ts';

export const catalogModule: DomainModuleDefinition = {
  id: 'catalog',
  name: 'Каталог, категории и модификаторы',
  owner: 'commerce-catalog',
  version: '1.0.0',
  routePrefixes: ['/api/admin/products', '/api/admin/categories', '/api/admin/modifiers'],
  mount: registerCatalogRoutes,
};
