import type { PgDatabase } from '../pg/client.ts';
import { getAppSetting, setAppSetting } from '../db.ts';

export const APP_VERSION = process.env.APP_VERSION?.trim() || 'v1.0.0';
export const DEFAULT_UPDATE_REPO_URL = 'https://github.com/john-mavlonov/Restavo_site';
export const UPDATER_SETTINGS_KEY = 'system_updater_config';

export interface ReleaseInfo {
  tagName: string;
  name: string;
  body: string;
  publishedAt: string;
  htmlUrl: string;
  prerelease: boolean;
}

export interface UpdateConfig {
  repoUrl: string;
  autoCheck: boolean;
  intervalMin: number;
  githubToken: string;
}

export interface UpdateStatusSnapshot {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  repoUrl: string;
  autoCheck: boolean;
  intervalMin: number;
  hasToken: boolean;
  lastCheckedAt: string;
  lastError: string;
  webhookEnabled: boolean;
  releases: ReleaseInfo[];
}

export interface ApplyUpdateResult {
  triggered: boolean;
  command: string;
  message: string;
  error?: string;
  statusCode?: number;
}

export interface UpdateProgressSnapshot {
  webhookEnabled: boolean;
  agentReachable: boolean;
  status: 'idle' | 'running' | 'success' | 'failed';
  action: string;
  targetTag: string;
  startedAt: string;
  finishedAt: string;
  exitCode: number | null;
  logLines: string[];
}

interface UpdateCacheState {
  releases: ReleaseInfo[];
  latestVersion: string;
  updateAvailable: boolean;
  lastCheckedAt: string;
  lastError: string;
}

const updateCache: UpdateCacheState = {
  releases: [],
  latestVersion: APP_VERSION,
  updateAvailable: false,
  lastCheckedAt: '',
  lastError: '',
};

const DEFAULT_CONFIG: UpdateConfig = {
  repoUrl: DEFAULT_UPDATE_REPO_URL,
  autoCheck: true,
  intervalMin: 10,
  githubToken: '',
};

export function parseSemverParts(version: string): [number, number, number] {
  let clean = version.trim().replace(/^v/i, '');
  const metaIdx = clean.search(/[-+]/);
  if (metaIdx >= 0) {
    clean = clean.slice(0, metaIdx);
  }
  const parts = clean.split('.');
  const out: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < 3 && i < parts.length; i += 1) {
    const n = Number.parseInt(parts[i] ?? '0', 10);
    out[i] = Number.isFinite(n) && n >= 0 ? n : 0;
  }
  return out;
}

export function isNewerVersion(latest: string, current: string): boolean {
  if (!latest.trim()) return false;
  const a = parseSemverParts(latest);
  const b = parseSemverParts(current);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) {
      return a[i] > b[i];
    }
  }
  return false;
}

export function buildReleasesApiUrl(repoUrl: string): string {
  let u = repoUrl.trim();
  if (!u) u = DEFAULT_UPDATE_REPO_URL;
  if (u.toLowerCase().endsWith('.json') || u.includes('api.github.com/repos/')) {
    return u;
  }
  u = u.replace(/\/+$/, '').replace(/\.git$/i, '');
  u = u.replace(/^https?:\/\/github\.com\//i, '');
  const parts = u.split('/').filter(Boolean);
  if (parts.length >= 2) {
    return `https://api.github.com/repos/${parts[0]}/${parts[1]}/releases?per_page=15`;
  }
  return 'https://api.github.com/repos/john-mavlonov/Restavo_site/releases?per_page=15';
}

function unescapeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/g, '&');
}

export function cleanAtomHtml(raw: string): string {
  let s = unescapeXmlEntities(raw);
  s = s.replace(/<\/p>\s*<p[^>]*>/gi, '\n\n');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/li>\s*<li[^>]*>/gi, '\n• ');
  s = s.replace(/<[^>]+>/g, '');
  s = unescapeXmlEntities(s);
  return s
    .split('\n')
    .map((ln) => ln.trim())
    .filter(Boolean)
    .join('\n');
}

export function parseTagsAtomXml(xml: string, repoUrl: string): ReleaseInfo[] {
  const cleanRepo = (repoUrl.trim() || DEFAULT_UPDATE_REPO_URL)
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '');

  const entries: ReleaseInfo[] = [];
  const entryRegex = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let match: RegExpExecArray | null;

  while ((match = entryRegex.exec(xml)) !== null) {
    const block = match[1] ?? '';
    const extractTag = (tagName: string): string => {
      const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
      const m = re.exec(block);
      return (m?.[1] ?? '').trim();
    };
    const linkMatch = /<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?>/i.exec(block);
    const href = unescapeXmlEntities(linkMatch?.[1] ?? '');
    const id = unescapeXmlEntities(extractTag('id'));
    const updated = unescapeXmlEntities(extractTag('updated'));
    const title = unescapeXmlEntities(extractTag('title'));
    const content = extractTag('content');

    let tag = '';
    const tagIdx = href.lastIndexOf('/tag/');
    if (tagIdx >= 0) {
      tag = href.slice(tagIdx + 5).trim();
    }
    if (!tag && id.includes('/')) {
      tag = id.slice(id.lastIndexOf('/') + 1).trim();
    }
    if (!tag) continue;

    let body = cleanAtomHtml(content);
    if (!body) body = title.trim();
    if (!body) body = `Тег ${tag} в репозитории GitHub.`;

    let name = title.trim();
    if (!name || name === tag) {
      name = `RESTAVO ${tag}`;
    }

    entries.push({
      tagName: tag,
      name,
      body,
      publishedAt: updated.trim(),
      htmlUrl: href || `${cleanRepo}/releases/tag/${tag}`,
      prerelease: /-(alpha|beta|rc)/i.test(tag),
    });
  }

  return entries;
}

/**
 * Fetches GitHub Atom feed (releases.atom first for full release notes without truncation,
 * falling back to tags.atom) in a single request with ZERO GitHub REST API rate limit.
 */
export async function fetchGitHubTagsAtom(
  repoUrl: string,
  signal?: AbortSignal,
): Promise<ReleaseInfo[]> {
  let u = (repoUrl.trim() || DEFAULT_UPDATE_REPO_URL)
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '');
  if (!/^https?:\/\/github\.com\//i.test(u)) {
    throw new Error('Not a github.com URL');
  }
  const headers = {
    'User-Agent': `RESTAVO-Updater/${APP_VERSION}`,
    Accept: 'application/atom+xml, application/xml, text/xml',
  };

  for (const feedPath of ['/releases.atom', '/tags.atom']) {
    try {
      const resp = await fetch(`${u}${feedPath}`, { method: 'GET', headers, signal });
      if (!resp.ok) continue;
      const xml = await resp.text();
      const parsed = parseTagsAtomXml(xml, u);
      if (parsed.length > 0) return parsed;
    } catch {
      // Try next feed
    }
  }
  throw new Error('atom feed unavailable');
}

async function fetchGitHubTagDetails(
  apiBase: string,
  tagName: string,
  commitSha: string,
  token: string,
  signal?: AbortSignal,
): Promise<{ body: string; publishedAt: string }> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': `RESTAVO-Updater/${APP_VERSION}`,
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const doGetJson = async <T,>(url: string): Promise<T | null> => {
    try {
      const resp = await fetch(url, { method: 'GET', headers, signal });
      if (!resp.ok) return null;
      return (await resp.json()) as T;
    } catch {
      return null;
    }
  };

  const ref = await doGetJson<{ object?: { type?: string; sha?: string } }>(
    `${apiBase}/git/ref/tags/${encodeURIComponent(tagName)}`,
  );
  if (ref?.object?.type === 'tag' && ref.object.sha) {
    const tagObj = await doGetJson<{ message?: string; tagger?: { date?: string } }>(
      `${apiBase}/git/tags/${encodeURIComponent(ref.object.sha)}`,
    );
    if (tagObj?.message?.trim()) {
      return {
        body: tagObj.message.trim(),
        publishedAt: tagObj.tagger?.date ?? '',
      };
    }
  }

  if (commitSha) {
    const commitObj = await doGetJson<{ commit?: { message?: string; author?: { date?: string } } }>(
      `${apiBase}/commits/${encodeURIComponent(commitSha)}`,
    );
    if (commitObj?.commit) {
      return {
        body: (commitObj.commit.message ?? '').trim(),
        publishedAt: commitObj.commit.author?.date ?? '',
      };
    }
  }

  return { body: '', publishedAt: '' };
}

export async function loadUpdateConfig(db: PgDatabase): Promise<UpdateConfig> {
  const stored = await getAppSetting<Partial<UpdateConfig>>(db, UPDATER_SETTINGS_KEY, DEFAULT_CONFIG);
  const repoUrl = typeof stored?.repoUrl === 'string' && stored.repoUrl.trim()
    ? stored.repoUrl.trim()
    : DEFAULT_UPDATE_REPO_URL;
  const autoCheck = stored?.autoCheck !== false;
  const rawInterval = Number(stored?.intervalMin);
  const intervalMin = Number.isFinite(rawInterval) && rawInterval >= 1
    ? Math.min(1440, Math.round(rawInterval))
    : 10;
  let githubToken = typeof stored?.githubToken === 'string' ? stored.githubToken.trim() : '';
  if (!githubToken && process.env.GITHUB_TOKEN?.trim()) {
    githubToken = process.env.GITHUB_TOKEN.trim();
  }
  return { repoUrl, autoCheck, intervalMin, githubToken };
}

export async function saveUpdateConfig(
  db: PgDatabase,
  input: {
    repoUrl?: string;
    autoCheck?: boolean;
    intervalMin?: number;
    githubToken?: string;
  },
): Promise<UpdateConfig> {
  const currentStored = await getAppSetting<Partial<UpdateConfig>>(db, UPDATER_SETTINGS_KEY, DEFAULT_CONFIG);
  const repoUrl = typeof input.repoUrl === 'string' && input.repoUrl.trim()
    ? input.repoUrl.trim()
    : (currentStored?.repoUrl?.trim() || DEFAULT_UPDATE_REPO_URL);
  const autoCheck = typeof input.autoCheck === 'boolean'
    ? input.autoCheck
    : currentStored?.autoCheck !== false;
  const parsedInterval = Number(input.intervalMin);
  const intervalMin = Number.isFinite(parsedInterval) && parsedInterval >= 1
    ? Math.min(1440, Math.round(parsedInterval))
    : (Number(currentStored?.intervalMin) >= 1 ? Math.round(Number(currentStored?.intervalMin)) : 10);

  let storedToken = typeof currentStored?.githubToken === 'string' ? currentStored.githubToken.trim() : '';
  if (input.githubToken === '__clear__') {
    storedToken = '';
  } else if (typeof input.githubToken === 'string' && input.githubToken.trim() !== '') {
    storedToken = input.githubToken.trim();
  }

  const next: UpdateConfig = {
    repoUrl,
    autoCheck,
    intervalMin,
    githubToken: storedToken,
  };
  await setAppSetting<UpdateConfig>(db, UPDATER_SETTINGS_KEY, next);
  return loadUpdateConfig(db);
}

export async function refreshUpdates(db: PgDatabase): Promise<void> {
  const cfg = await loadUpdateConfig(db);
  const apiUrl = buildReleasesApiUrl(cfg.repoUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    // 1. For public GitHub repos without a token, use tags.atom first (1 request, 0 rate limit)
    if (!cfg.githubToken && !cfg.repoUrl.trim().toLowerCase().endsWith('.json')) {
      try {
        const atomReleases = await fetchGitHubTagsAtom(cfg.repoUrl, controller.signal);
        if (atomReleases.length > 0) {
          let latest = APP_VERSION;
          for (const r of atomReleases) {
            if (!r.prerelease && r.tagName) {
              latest = r.tagName;
              break;
            }
          }
          if (latest === APP_VERSION && atomReleases[0]?.tagName) {
            latest = atomReleases[0].tagName;
          }
          updateCache.releases = atomReleases;
          updateCache.latestVersion = latest;
          updateCache.updateAvailable = isNewerVersion(latest, APP_VERSION);
          updateCache.lastCheckedAt = new Date().toISOString();
          updateCache.lastError = '';
          return;
        }
      } catch {
        // Fall through to GitHub REST API
      }
    }

    // 2. GitHub Releases API or custom JSON manifest
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': `RESTAVO-Updater/${APP_VERSION}`,
    };
    if (cfg.githubToken) {
      headers.Authorization = `Bearer ${cfg.githubToken}`;
    }

    const resp = await fetch(apiUrl, { method: 'GET', headers, signal: controller.signal });
    if (resp.status === 404) {
      updateCache.releases = [];
      updateCache.latestVersion = APP_VERSION;
      updateCache.updateAvailable = false;
      updateCache.lastError = 'Репозиторий или релизы не найдены (если репо приватный — укажите GitHub Token)';
      updateCache.lastCheckedAt = new Date().toISOString();
      return;
    }
    if (!resp.ok) {
      updateCache.lastError = `Ошибка ответа сервера обновлений (HTTP ${resp.status})`;
      updateCache.lastCheckedAt = new Date().toISOString();
      return;
    }

    const raw = (await resp.json()) as unknown;
    const rawList = Array.isArray(raw) ? raw : [];
    const out: ReleaseInfo[] = [];

    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      if (r.draft === true) continue;
      const tagName = String(r.tag_name ?? r.tagName ?? '').trim();
      if (!tagName) continue;
      const name = String(r.name ?? '').trim() || tagName;
      out.push({
        tagName,
        name,
        body: String(r.body ?? ''),
        publishedAt: String(r.published_at ?? r.publishedAt ?? ''),
        htmlUrl: String(r.html_url ?? r.htmlUrl ?? ''),
        prerelease: Boolean(r.prerelease),
      });
    }

    // 3. Fallback to GitHub /tags if /releases is empty
    if (out.length === 0 && apiUrl.includes('/releases')) {
      const apiBase = apiUrl.split('/releases')[0]!;
      const tagsResp = await fetch(`${apiBase}/tags?per_page=10`, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      if (tagsResp.ok) {
        const ghTags = (await tagsResp.json()) as Array<{ name?: string; commit?: { sha?: string } }>;
        const repoClean = cfg.repoUrl.trim().replace(/\/+$/, '').replace(/\.git$/i, '');
        for (const t of Array.isArray(ghTags) ? ghTags : []) {
          const tName = (t.name ?? '').trim();
          if (!tName) continue;
          const details = await fetchGitHubTagDetails(
            apiBase,
            tName,
            t.commit?.sha ?? '',
            cfg.githubToken,
            controller.signal,
          );
          out.push({
            tagName: tName,
            name: `RESTAVO ${tName}`,
            body: details.body || `Тег ${tName} в репозитории GitHub.`,
            publishedAt: details.publishedAt,
            htmlUrl: `${repoClean}/releases/tag/${tName}`,
            prerelease: /-(alpha|beta|rc)/i.test(tName),
          });
        }
      }
    }

    let latest = APP_VERSION;
    for (const r of out) {
      if (!r.prerelease && r.tagName) {
        latest = r.tagName;
        break;
      }
    }
    if (latest === APP_VERSION && out[0]?.tagName) {
      latest = out[0].tagName;
    }

    updateCache.releases = out;
    updateCache.latestVersion = latest;
    updateCache.updateAvailable = isNewerVersion(latest, APP_VERSION);
    updateCache.lastCheckedAt = new Date().toISOString();
    updateCache.lastError = '';
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    updateCache.lastError = `Не удалось подключиться к серверу обновлений: ${msg}`;
    updateCache.lastCheckedAt = new Date().toISOString();
  } finally {
    clearTimeout(timeout);
  }
}

export async function getUpdateStatus(db: PgDatabase): Promise<UpdateStatusSnapshot> {
  const cfg = await loadUpdateConfig(db);
  return {
    currentVersion: APP_VERSION,
    latestVersion: updateCache.latestVersion || APP_VERSION,
    updateAvailable: updateCache.updateAvailable,
    repoUrl: cfg.repoUrl,
    autoCheck: cfg.autoCheck,
    intervalMin: cfg.intervalMin,
    hasToken: Boolean(cfg.githubToken),
    lastCheckedAt: updateCache.lastCheckedAt,
    lastError: updateCache.lastError,
    webhookEnabled: Boolean(process.env.UPDATER_WEBHOOK_URL?.trim()),
    releases: updateCache.releases,
  };
}

export async function checkUpdatesNow(db: PgDatabase): Promise<UpdateStatusSnapshot> {
  await refreshUpdates(db);
  return getUpdateStatus(db);
}

export async function getUpdateProgress(): Promise<UpdateProgressSnapshot> {
  const webhookUrl = process.env.UPDATER_WEBHOOK_URL?.trim() || '';
  if (!webhookUrl) {
    return {
      webhookEnabled: false,
      agentReachable: false,
      status: 'idle',
      action: '',
      targetTag: '',
      startedAt: '',
      finishedAt: '',
      exitCode: null,
      logLines: [],
    };
  }

  const statusUrl = webhookUrl.replace(/\/apply\/?$/i, '/status');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const headers: Record<string, string> = {};
    const secret = process.env.UPDATER_SECRET?.trim();
    if (secret) {
      headers['X-Restavo-Updater-Secret'] = secret;
    }
    const resp = await fetch(statusUrl, { method: 'GET', headers, signal: controller.signal });
    if (!resp.ok) {
      return {
        webhookEnabled: true,
        agentReachable: false,
        status: 'idle',
        action: '',
        targetTag: '',
        startedAt: '',
        finishedAt: '',
        exitCode: null,
        logLines: [],
      };
    }
    const data = (await resp.json()) as Partial<UpdateProgressSnapshot>;
    return {
      webhookEnabled: true,
      agentReachable: true,
      status: data.status === 'running' || data.status === 'success' || data.status === 'failed' ? data.status : 'idle',
      action: String(data.action ?? ''),
      targetTag: String(data.targetTag ?? ''),
      startedAt: String(data.startedAt ?? ''),
      finishedAt: String(data.finishedAt ?? ''),
      exitCode: typeof data.exitCode === 'number' ? data.exitCode : null,
      logLines: Array.isArray(data.logLines) ? data.logLines.map(String) : [],
    };
  } catch {
    return {
      webhookEnabled: true,
      agentReachable: false,
      status: 'idle',
      action: '',
      targetTag: '',
      startedAt: '',
      finishedAt: '',
      exitCode: null,
      logLines: [],
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function applyUpdate(input: {
  tag: string;
  action?: string;
}): Promise<ApplyUpdateResult> {
  const tag = input.tag.trim();
  if (!/^(latest|main|v?[0-9]+\.[0-9]+\.[0-9]+([a-zA-Z0-9._-]*)?)$/.test(tag)) {
    return {
      triggered: false,
      command: '',
      message: `Недопустимый формат тега версии: ${tag}`,
      error: `Недопустимый формат тега версии: ${tag}`,
      statusCode: 400,
    };
  }
  const action = input.action === 'rollback' ? 'rollback' : 'update';
  const command = `sudo restavo ${action} ${tag}`;
  const webhookUrl = process.env.UPDATER_WEBHOOK_URL?.trim() || '';

  if (!webhookUrl) {
    return {
      triggered: false,
      command,
      message: 'Авто-агент обновления не подключён. Выполните команду на сервере:',
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    const secret = process.env.UPDATER_SECRET?.trim();
    if (secret) {
      headers['X-Restavo-Updater-Secret'] = secret;
    }
    const resp = await fetch(webhookUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ action, tag }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      return {
        triggered: false,
        command,
        message: `Не удалось связаться с updater-агентом (HTTP ${resp.status}). Выполните вручную: ${command}`,
        error: `Не удалось связаться с updater-агентом. Выполните вручную: ${command}`,
        statusCode: 502,
      };
    }
    return {
      triggered: true,
      command,
      message: `Запущен процесс ${action} до ${tag} (создаётся бэкап БД, перезапуск ~5 сек)`,
    };
  } catch {
    return {
      triggered: false,
      command,
      message: `Не удалось связаться с updater-агентом. Выполните вручную: ${command}`,
      error: `Не удалось связаться с updater-агентом. Выполните вручную: ${command}`,
      statusCode: 502,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export function startUpdateChecker(db: PgDatabase): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const scheduleNext = (delayMs: number) => {
    if (stopped) return;
    timer = setTimeout(() => {
      void tick();
    }, delayMs);
    timer.unref?.();
  };

  const tick = async () => {
    if (stopped) return;
    let intervalMin = 10;
    try {
      const cfg = await loadUpdateConfig(db);
      intervalMin = Math.max(1, cfg.intervalMin || 10);
      if (cfg.autoCheck) {
        await refreshUpdates(db);
      }
    } catch {
      // Never crash background loop
    }
    scheduleNext(intervalMin * 60 * 1000);
  };

  // Initial check 8 seconds after startup (same cadence as TRAXIO)
  scheduleNext(8000);

  return () => {
    stopped = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
}
