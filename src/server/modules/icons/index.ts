import type { DomainModuleDefinition } from '../../core/moduleRegistry.ts';
import { registerIconsRoutes } from './routes.ts';

export const iconsModule: DomainModuleDefinition = {
  id: 'icons',
  name: 'Централизованная система иконок',
  owner: 'design-system',
  version: '1.0.0',
  routePrefixes: ['/api/admin/icons'],
  mount: registerIconsRoutes,
};
