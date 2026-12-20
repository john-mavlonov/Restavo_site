import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs']);
const IMPORT_RE =
  /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g;

const FORBIDDEN_SQLITE_SPECIFIERS = new Set([
  'node:sqlite',
  'sqlite',
  'sqlite3',
  'better-sqlite3',
]);

function walkFiles(dir, result = []) {
  if (!fs.existsSync(dir)) return result;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, result);
    } else if (SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      result.push(full);
    }
  }
  return result;
}

function extractAllImports(sourceText) {
  const imports = [];
  let match;
  IMPORT_RE.lastIndex = 0;
  while ((match = IMPORT_RE.exec(sourceText)) !== null) {
    const specifier = match[1] || match[2] || match[3];
    if (specifier) {
      imports.push(specifier);
    }
  }
  return imports;
}

function resolveImportPath(fromFile, specifier) {
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.mjs`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
    path.join(base, 'index.js'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return base;
}

function toPosixRel(rootDir, absPath) {
  return path.relative(rootDir, absPath).split(path.sep).join('/');
}

function getModuleName(relPath) {
  const m = relPath.match(/^src\/server\/modules\/([^/]+)\//);
  return m ? m[1] : null;
}

export function checkProjectBoundaries(rootDir = process.cwd()) {
  const violations = [];
  const srcDir = path.join(rootDir, 'src');
  const modulesDir = path.join(srcDir, 'server', 'modules');
  const files = walkFiles(srcDir);
  const rootServer = path.join(rootDir, 'server.ts');
  if (fs.existsSync(rootServer)) {
    files.push(rootServer);
  }

  // Rule 5: Every domain directory under src/server/modules/* must expose index.ts
  const moduleDirs = new Set();
  if (fs.existsSync(modulesDir)) {
    for (const entry of fs.readdirSync(modulesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      moduleDirs.add(entry.name);
      const indexFile = path.join(modulesDir, entry.name, 'index.ts');
      if (!fs.existsSync(indexFile)) {
        violations.push({
          rule: 'module-entry-required',
          file: `src/server/modules/${entry.name}`,
          target: `src/server/modules/${entry.name}/index.ts`,
          message: `Доменный модуль "${entry.name}" обязан иметь публичную точку входа index.ts.`,
        });
      }
    }
  }

  // Track directed edges between domain modules for cycle detection
  const moduleGraph = new Map();
  for (const mod of moduleDirs) {
    moduleGraph.set(mod, new Set());
  }

  for (const absFile of files) {
    const relFile = toPosixRel(rootDir, absFile);
    const isTestFile = /\.(test|spec)\.[tj]sx?$/.test(relFile);
    const isOfflineSqliteMigrator = relFile === 'src/server/pg/sqliteMigrator.ts';
    const sourceText = fs.readFileSync(absFile, 'utf8');
    const imports = extractAllImports(sourceText);

    const sourceModule = getModuleName(relFile);
    const isServerFile = relFile === 'server.ts' || relFile.startsWith('src/server/');
    const isClientFile =
      relFile.startsWith('src/components/') ||
      relFile.startsWith('src/context/') ||
      relFile.startsWith('src/api/') ||
      relFile === 'src/App.tsx' ||
      relFile === 'src/main.tsx';

    for (const specifier of imports) {
      // Rule 6 (ARC-145): Zero SQLite imports in runtime code (only allowed in offline sqliteMigrator & tests)
      if (!isTestFile && !isOfflineSqliteMigrator && FORBIDDEN_SQLITE_SPECIFIERS.has(specifier)) {
        violations.push({
          rule: 'no-sqlite-in-runtime',
          file: relFile,
          target: specifier,
          message: `Запрещённый импорт SQLite ("${specifier}") в рантайме "${relFile}". Рантайм RESTAVO обязан работать исключительно на PostgreSQL.`,
        });
        continue;
      }

      if (!specifier.startsWith('.')) {
        continue;
      }

      const resolvedAbs = resolveImportPath(absFile, specifier);
      const relTarget = toPosixRel(rootDir, resolvedAbs);
      const targetModule = getModuleName(relTarget);

      // Rule 6b: Runtime files must never import the offline SQLite migrator utility
      if (!isTestFile && relTarget === 'src/server/pg/sqliteMigrator.ts') {
        violations.push({
          rule: 'no-sqlite-in-runtime',
          file: relFile,
          target: relTarget,
          message: `Рантайм-файл "${relFile}" не может импортировать офлайн-утилиту миграции "${relTarget}".`,
        });
      }

      // Rule 1: Cross-module imports inside src/server/modules/* must ONLY target ../<domain>/index.ts
      if (sourceModule && targetModule && sourceModule !== targetModule) {
        if (!moduleGraph.has(sourceModule)) moduleGraph.set(sourceModule, new Set());
        moduleGraph.get(sourceModule).add(targetModule);

        const expectedEntry = `src/server/modules/${targetModule}/index.ts`;
        if (relTarget !== expectedEntry) {
          violations.push({
            rule: 'no-cross-module-internals',
            file: relFile,
            target: relTarget,
            message: `Запрещённый импорт внутреннего файла "${relTarget}" из модуля "${sourceModule}". Используйте публичный "${expectedEntry}".`,
          });
        }
      }

      // Rule 3: Client code must never import server modules
      if (isClientFile && !isTestFile && relTarget.startsWith('src/server/')) {
        violations.push({
          rule: 'no-client-server-leak',
          file: relFile,
          target: relTarget,
          message: `Клиентский модуль "${relFile}" не может импортировать серверный файл "${relTarget}".`,
        });
      }

      // Rule 4: Server code must never import React admin/storefront views or React context
      if (
        isServerFile &&
        !isTestFile &&
        (relTarget.startsWith('src/components/views/') || relTarget.startsWith('src/context/'))
      ) {
        violations.push({
          rule: 'no-server-react-view-leak',
          file: relFile,
          target: relTarget,
          message: `Серверный файл "${relFile}" не может импортировать React UI-модуль "${relTarget}".`,
        });
      }
    }
  }

  // Rule 2: Detect cycles between domain modules via DFS
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map();
  const stack = [];

  function dfs(node) {
    color.set(node, GRAY);
    stack.push(node);
    const neighbors = moduleGraph.get(node) ?? new Set();
    for (const next of neighbors) {
      const state = color.get(next) ?? WHITE;
      if (state === GRAY) {
        const cycleStart = stack.indexOf(next);
        const cyclePath = [...stack.slice(cycleStart), next].join(' -> ');
        violations.push({
          rule: 'no-circular-modules',
          file: `src/server/modules/${node}`,
          target: `src/server/modules/${next}`,
          message: `Обнаружена циклическая зависимость между модулями: ${cyclePath}`,
        });
      } else if (state === WHITE) {
        dfs(next);
      }
    }
    stack.pop();
    color.set(node, BLACK);
  }

  for (const mod of moduleGraph.keys()) {
    if ((color.get(mod) ?? WHITE) === WHITE) {
      dfs(mod);
    }
  }

  return {
    ok: violations.length === 0,
    checkedFilesCount: files.length,
    modulesCount: moduleDirs.size,
    violations,
  };
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const report = checkProjectBoundaries(process.cwd());
  if (!report.ok) {
    console.error(
      `[boundaries] FAIL: найдено нарушений: ${report.violations.length} (проверено файлов: ${report.checkedFilesCount}, модулей: ${report.modulesCount})`,
    );
    for (const v of report.violations) {
      console.error(`  - [${v.rule}] ${v.file} -> ${v.target}: ${v.message}`);
    }
    process.exit(1);
  }
  console.log(
    `[boundaries] OK: 0 нарушений (проверено файлов: ${report.checkedFilesCount}, доменных модулей: ${report.modulesCount})`,
  );
}
