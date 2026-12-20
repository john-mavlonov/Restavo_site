import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const ARTIFACT_PATH = process.env.RESTAVO_QUALITY_ARTIFACT_PATH
  ? path.resolve(process.env.RESTAVO_QUALITY_ARTIFACT_PATH)
  : path.resolve(ROOT, 'data', 'quality-gate-artifact.json');

function readStrictTsFlag() {
  try {
    const raw = fs.readFileSync(path.resolve(ROOT, 'tsconfig.json'), 'utf8');
    const parsed = JSON.parse(raw);
    return Boolean(parsed?.compilerOptions?.strict);
  } catch {
    return false;
  }
}

function getCommitSha() {
  const res = spawnSync('git', ['rev-parse', '--short', 'HEAD'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  if (res.status === 0 && res.stdout.trim()) {
    return res.stdout.trim();
  }
  return 'workspace';
}

function runCheck(id, label, command, args) {
  const started = Date.now();
  const res = spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    env: process.env,
    shell: process.platform === 'win32',
  });
  const durationMs = Date.now() - started;
  const exitCode = typeof res.status === 'number' ? res.status : 1;
  const passed = exitCode === 0;
  const combined = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim();
  const lines = combined
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const summary =
    lines.length > 0
      ? lines.slice(-2).join(' | ').slice(0, 260)
      : passed
        ? 'Проверка пройдена без ошибок'
        : 'Проверка завершилась с ошибкой';

  console.log(`[quality-gate] ${passed ? 'PASS' : 'FAIL'} ${id} (${durationMs}ms) — ${summary}`);
  if (!passed && combined) {
    console.error(combined.slice(0, 1500));
  }

  return {
    id,
    label,
    command: `${command} ${args.join(' ')}`,
    passed,
    exitCode,
    durationMs,
    summary,
  };
}

const totalStarted = Date.now();
const checks = [
  runCheck('typecheck', 'Strict TypeScript (tsc --noEmit)', 'npx', ['tsc', '--noEmit']),
  runCheck('boundaries', 'Архитектурные границы модулей', 'node', ['scripts/check-boundaries.mjs']),
  runCheck('tests', 'Автотесты (unit + domain + PostgreSQL + API + Outbox + Security + Checkout + Marketing + Logistics + Analytics + CMS + Catalog + Modifiers + AST + Chapter 20)', 'npx', [
    'tsx',
    '--test',
    'src/utils/commerceEngine.test.ts',
    'src/utils/themeEngine.test.ts',
    'src/server/boundaries.test.ts',
    'src/server/pg/postgres.test.ts',
    'src/server/core/apiPlatform.test.ts',
    'src/server/core/outboxWorker.test.ts',
    'src/server/core/securityVault.test.ts',
    'src/server/core/rbacDefense.test.ts',
    'src/server/core/licensingSso.test.ts',
    'src/server/core/cartValidation.test.ts',
    'src/server/core/checkoutPipeline.test.ts',
    'src/server/core/paymentGateway.test.ts',
    'src/server/core/loyaltySms.test.ts',
    'src/server/core/marketingEngine.test.ts',
    'src/server/core/logisticsEngine.test.ts',
    'src/server/core/analyticsEngine.test.ts',
    'src/server/core/cmsEngine.test.ts',
    'src/server/core/integrationsEngine.test.ts',
    'src/server/core/catalogMerchandising.test.ts',
    'src/server/core/modifierManager.test.ts',
    'src/server/core/promotionAst.test.ts',
    'src/server/core/promoCodesChannels.test.ts',
    'src/server/core/guestCabinetCrm.test.ts',
    'src/server/core/kitchenShifts.test.ts',
    'src/server/core/tablesQuality.test.ts',
    'src/server/core/inventoryRecipes.test.ts',
    'src/server/core/reservations.test.ts',
    'src/server/server.test.ts',
  ]),
  runCheck('build', 'Production сборка Vite', 'npx', ['vite', 'build']),
];

const totalDurationMs = Date.now() - totalStarted;
const passed = checks.every((c) => c.passed);

const artifact = {
  schemaVersion: 1,
  passed,
  generatedAt: new Date().toISOString(),
  commitSha: getCommitSha(),
  nodeVersion: process.version,
  strictTsEnabled: readStrictTsFlag(),
  totalDurationMs,
  checks,
};

fs.mkdirSync(path.dirname(ARTIFACT_PATH), { recursive: true });
fs.writeFileSync(ARTIFACT_PATH, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
console.log(
  `[quality-gate] Artifact saved: ${path.relative(ROOT, ARTIFACT_PATH)} (passed=${passed}, total=${totalDurationMs}ms)`,
);

if (!passed) {
  process.exit(1);
}
