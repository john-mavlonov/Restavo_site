import type { Express } from 'express';

export interface DomainModuleDescriptor {
  id: string;
  name: string;
  owner: string;
  version: string;
  routePrefixes: string[];
  publicEntry: string;
  initializedAt: string;
  status: 'active';
}

export interface DomainModuleDefinition {
  id: string;
  name: string;
  owner: string;
  version: string;
  routePrefixes: string[];
  mount: (app: Express) => void;
}

const registeredModules = new Map<string, DomainModuleDescriptor>();

export function resetDomainModules(): void {
  registeredModules.clear();
}

export function mountDomainModule(app: Express, mod: DomainModuleDefinition): DomainModuleDescriptor {
  mod.mount(app);
  const descriptor: DomainModuleDescriptor = {
    id: mod.id,
    name: mod.name,
    owner: mod.owner,
    version: mod.version,
    routePrefixes: [...mod.routePrefixes],
    publicEntry: `src/server/modules/${mod.id}/index.ts`,
    initializedAt: new Date().toISOString(),
    status: 'active',
  };
  registeredModules.set(mod.id, descriptor);
  return descriptor;
}

export function listDomainModules(): DomainModuleDescriptor[] {
  return Array.from(registeredModules.values());
}
