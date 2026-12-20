import type { DomainModuleDefinition } from '../../core/moduleRegistry.ts';
import { registerCrmRoutes } from './routes.ts';

export const crmModule: DomainModuleDefinition = {
  id: 'crm',
  name: 'CRM, гости и бонусный кабинет',
  owner: 'crm-loyalty',
  version: '1.0.0',
  routePrefixes: ['/api/public/guest', '/api/admin/customers'],
  mount: registerCrmRoutes,
};
