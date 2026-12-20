import type { DomainModuleDefinition } from '../../core/moduleRegistry.ts';
import { registerHealthRoutes } from './routes.ts';

export const healthModule: DomainModuleDefinition = {
  id: 'health',
  name: 'Состояние сервиса',
  owner: 'platform-ops',
  version: '1.0.0',
  routePrefixes: ['/api/health'],
  mount: registerHealthRoutes,
};
