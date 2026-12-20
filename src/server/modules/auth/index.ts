import type { DomainModuleDefinition } from '../../core/moduleRegistry.ts';
import { registerAuthRoutes } from './routes.ts';

export const authModule: DomainModuleDefinition = {
  id: 'auth',
  name: 'Аутентификация, SSO и Команда',
  owner: 'security-core',
  version: '1.0.0',
  routePrefixes: ['/api/auth', '/api/restavo/sso', '/api/admin/team'],
  mount: registerAuthRoutes,
};
