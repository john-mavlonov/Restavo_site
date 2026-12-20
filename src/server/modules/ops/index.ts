import type { DomainModuleDefinition } from '../../core/moduleRegistry.ts';
import { registerOpsRoutes } from './routes.ts';

export const opsModule: DomainModuleDefinition = {
  id: 'ops',
  name: 'Операции, аналитика, аудит и Quality Gate',
  owner: 'platform-ops',
  version: '1.0.0',
  routePrefixes: [
    '/api/admin/bootstrap',
    '/api/admin/superadmin',
    '/api/admin/ops',
    '/api/admin/logs',
    '/api/admin/analytics',
    '/api/admin/export',
    '/api/admin/audit-logs',
    '/api/admin/backup',
  ],
  mount: registerOpsRoutes,
};
