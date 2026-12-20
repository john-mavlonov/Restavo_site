import type { DomainModuleDefinition } from '../../core/moduleRegistry.ts';
import { registerCmsRoutes } from './routes.ts';

export const cmsModule: DomainModuleDefinition = {
  id: 'cms',
  name: 'Контентные страницы и Медиа',
  owner: 'content-cms',
  version: '1.0.0',
  routePrefixes: ['/api/admin/pages', '/api/admin/uploads', '/uploads'],
  mount: registerCmsRoutes,
};
