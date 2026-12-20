import type { DomainModuleDefinition } from '../../core/moduleRegistry.ts';
import { registerLogisticsRoutes } from './routes.ts';

export const logisticsModule: DomainModuleDefinition = {
  id: 'logistics',
  name: 'Логистика, зоны доставки и филиалы',
  owner: 'logistics-core',
  version: '1.0.0',
  routePrefixes: [
    '/api/public/address',
    '/api/public/delivery',
    '/api/public/tables',
    '/api/public/reservations',
    '/api/admin/branches',
    '/api/admin/tables',
    '/api/admin/reservations',
  ],
  mount: registerLogisticsRoutes,
};
