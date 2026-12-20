import type { DomainModuleDefinition } from '../../core/moduleRegistry.ts';
import { registerMarketingRoutes } from './routes.ts';

export const marketingModule: DomainModuleDefinition = {
  id: 'marketing',
  name: 'Маркетинг, акции и RFM',
  owner: 'growth-marketing',
  version: '1.0.0',
  routePrefixes: ['/api/admin/marketing'],
  mount: registerMarketingRoutes,
};
