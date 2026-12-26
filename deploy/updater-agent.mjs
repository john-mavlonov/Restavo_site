#!/usr/bin/env node
/**
 * RESTAVO One-Click Host Updater Agent (zero external dependencies)
 * Runs on the VPS host as systemd service `restavo-updater.service`.
 * Listens on port 3039 (bound to host/docker bridge, never exposed publicly via Nginx).
 * Authenticated via X-Restavo-Updater-Secret (timing-safe comparison).
 */

import crypto from 'node:crypto';
import http from 'node:http';
import { spawn } from 'node:child_process';

const PORT = Number(process.env.UPDATER_AGENT_PORT || 3039);
const HOST = process.env.UPDATER_AGENT_HOST || '0.0.0.0';
const SECRET = (process.env.UPDATER_SECRET || '').trim();
const CLI_PATH = process.env.RESTAVO_CLI_PATH || '/usr/local/bin/restavo';

if (!SECRET) {
  console.error('[restavo-updater] FATAL: UPDATER_SECRET is not set.');
  process.exit(1);
}

const TAG_REGEX = /^(latest|main|v?[0-9]+\.[0-9]+\.[0-9]+([a-zA-Z0-9._-]*)?)$/;
const ANSI_REGEX = /\x1b\[[0-9;]*m/g;

const state = {
  status: 'idle', // idle | running | success | failed
  action: '',
  targetTag: '',
  startedAt: '',
  finishedAt: '',
  exitCode: null,
  logLines: [],
};

function appendLog(chunk) {
  const cleaned = String(chunk).replace(ANSI_REGEX, '');
  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line) continue;
    state.logLines.push(line);
    if (state.logLines.length > 120) {
      state.logLines.shift();
    }
  }
}

function isAuthorized(req) {
  const provided = String(req.headers['x-restavo-updater-secret'] || '').trim();
  if (!provided || provided.length !== SECRET.length) return false;
  return crypto.timingSafeEqual(Buffer.from(provided, 'utf8'), Buffer.from(SECRET, 'utf8'));
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 32 * 1024) {
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && url === '/health') {
    return sendJson(res, 200, { ok: true, status: state.status });
  }

  if (!isAuthorized(req)) {
    return sendJson(res, 401, { error: 'Unauthorized updater secret' });
  }

  if (req.method === 'GET' && url === '/status') {
    return sendJson(res, 200, state);
  }

  if (req.method === 'POST' && url === '/apply') {
    if (state.status === 'running') {
      return sendJson(res, 409, {
        error: `Обновление (${state.action} ${state.targetTag}) уже выполняется.`,
        status: state,
      });
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      return sendJson(res, 400, { error: 'Invalid JSON payload' });
    }

    const action = body.action === 'rollback' ? 'rollback' : 'update';
    const tag = String(body.tag || '').trim();
    if (!TAG_REGEX.test(tag)) {
      return sendJson(res, 400, { error: `Недопустимый тег версии: ${tag}` });
    }

    state.status = 'running';
    state.action = action;
    state.targetTag = tag;
    state.startedAt = new Date().toISOString();
    state.finishedAt = '';
    state.exitCode = null;
    state.logLines = [`[${new Date().toLocaleTimeString('ru-RU')}] Запуск: restavo ${action} ${tag}`];

    // Spawn CLI directly without shell to prevent any command injection
    const child = spawn(CLI_PATH, [action, tag], {
      env: { ...process.env, PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    child.stdout.on('data', appendLog);
    child.stderr.on('data', appendLog);
    child.on('error', (err) => {
      appendLog(`Ошибка запуска процесса: ${err.message}`);
      state.status = 'failed';
      state.exitCode = -1;
      state.finishedAt = new Date().toISOString();
    });
    child.on('close', (code) => {
      state.exitCode = code;
      state.finishedAt = new Date().toISOString();
      state.status = code === 0 ? 'success' : 'failed';
      appendLog(
        code === 0
          ? `[${new Date().toLocaleTimeString('ru-RU')}] Готово: ${action} ${tag} завершён успешно.`
          : `[${new Date().toLocaleTimeString('ru-RU')}] Ошибка: процесс завершился с кодом ${code}.`,
      );
    });

    return sendJson(res, 202, {
      accepted: true,
      action,
      tag,
      status: state.status,
    });
  }

  return sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, HOST, () => {
  console.log(`[restavo-updater] Listening on http://${HOST}:${PORT} (CLI: ${CLI_PATH})`);
});
