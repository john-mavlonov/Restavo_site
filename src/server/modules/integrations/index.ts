import type { DomainModuleDefinition } from '../../core/moduleRegistry.ts';
import { registerIntegrationsRoutes } from './routes.ts';

export const integrationsModule: DomainModuleDefinition = {
  id: 'integrations',
  name: 'Интеграции, Vault и Telegram-бот',
  owner: 'integrations-hub',
  version: '1.0.0',
  routePrefixes: ['/api/admin/integrations', '/api/admin/telegram', '/api/webhooks/telegram'],
  mount: registerIntegrationsRoutes,
};
