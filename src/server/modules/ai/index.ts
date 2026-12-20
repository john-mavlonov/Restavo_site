import type { DomainModuleDefinition } from '../../core/moduleRegistry.ts';
import { registerAiRoutes } from './routes.ts';

export const aiModule: DomainModuleDefinition = {
  id: 'ai',
  name: 'ИИ-аналитика (Gemini Gateway)',
  owner: 'ai-platform',
  version: '1.0.0',
  routePrefixes: ['/api/ai'],
  mount: registerAiRoutes,
};
