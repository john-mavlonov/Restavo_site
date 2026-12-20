import express, { type Express } from 'express';
import {
  mountDomainModule,
  resetDomainModules,
  type DomainModuleDefinition,
  type DomainModuleDescriptor,
} from './core/moduleRegistry.ts';
import { apiVersionRewriteMiddleware, requestContextMiddleware } from './core/requestContext.ts';
import { createRateLimitMiddleware, securityHeadersMiddleware } from './core/defenseInDepth.ts';
import { getDb } from './db.ts';
import { healthModule } from './modules/health/index.ts';
import { authModule } from './modules/auth/index.ts';
import { storefrontModule } from './modules/storefront/index.ts';
import { ordersModule } from './modules/orders/index.ts';
import { paymentsModule } from './modules/payments/index.ts';
import { logisticsModule } from './modules/logistics/index.ts';
import { catalogModule } from './modules/catalog/index.ts';
import { marketingModule } from './modules/marketing/index.ts';
import { crmModule } from './modules/crm/index.ts';
import { cmsModule } from './modules/cms/index.ts';
import { iconsModule } from './modules/icons/index.ts';
import { integrationsModule } from './modules/integrations/index.ts';
import { aiModule } from './modules/ai/index.ts';
import { opsModule } from './modules/ops/index.ts';

export const DOMAIN_MODULES: DomainModuleDefinition[] = [
  healthModule,
  authModule,
  storefrontModule,
  ordersModule,
  paymentsModule,
  logisticsModule,
  catalogModule,
  marketingModule,
  crmModule,
  cmsModule,
  iconsModule,
  integrationsModule,
  aiModule,
  opsModule,
];

export interface CreatedServerApp {
  app: Express;
  modules: DomainModuleDescriptor[];
}

export function createApp(): CreatedServerApp {
  const app = express();
  app.use(requestContextMiddleware);
  app.use(securityHeadersMiddleware);
  app.use(apiVersionRewriteMiddleware);

  // ARC-159: Differentiated rate limiting by API contour
  const authLimiter = createRateLimitMiddleware('auth', getDb);
  const otpLimiter = createRateLimitMiddleware('otp', getDb);
  const checkoutLimiter = createRateLimitMiddleware('checkout', getDb);
  const webhookLimiter = createRateLimitMiddleware('webhooks', getDb);

  app.use('/api/auth/login', authLimiter);
  app.use('/api/auth/mfa/verify', authLimiter);
  app.use('/api/auth/password-reset', authLimiter);
  app.use('/api/public/guest/request-code', otpLimiter);
  app.use('/api/public/guest/verify-code', otpLimiter);
  app.use('/api/public/orders', checkoutLimiter);
  app.use('/api/webhooks', webhookLimiter);

  const defaultJsonParser = express.json({ limit: '2mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/admin/uploads') {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

  resetDomainModules();
  const modules = DOMAIN_MODULES.map((mod) => mountDomainModule(app, mod));

  return { app, modules };
}
