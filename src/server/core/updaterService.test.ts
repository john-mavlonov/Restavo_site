import test from 'node:test';
import assert from 'node:assert/strict';
import { createPgDatabase } from '../pg/client.ts';
import { runMigrations } from '../pg/migrations.ts';
import {
  applyUpdate,
  buildReleasesApiUrl,
  getUpdateProgress,
  isNewerVersion,
  loadUpdateConfig,
  parseSemverParts,
  parseTagsAtomXml,
  saveUpdateConfig,
} from './updaterService.ts';

test('parseSemverParts & isNewerVersion handle standard and prerelease SemVer tags', () => {
  assert.deepEqual(parseSemverParts('v1.2.3'), [1, 2, 3]);
  assert.deepEqual(parseSemverParts('1.10.0-rc.1+build.5'), [1, 10, 0]);
  assert.equal(isNewerVersion('v1.10.0', 'v1.9.9'), true);
  assert.equal(isNewerVersion('v2.0.0', 'v1.99.99'), true);
  assert.equal(isNewerVersion('v1.0.0', 'v1.0.0'), false);
  assert.equal(isNewerVersion('v0.9.9', 'v1.0.0'), false);
  assert.equal(isNewerVersion('', 'v1.0.0'), false);
});

test('buildReleasesApiUrl converts GitHub repo URLs and preserves custom JSON manifests', () => {
  assert.equal(
    buildReleasesApiUrl('https://github.com/john-mavlonov/restavo'),
    'https://api.github.com/repos/john-mavlonov/restavo/releases?per_page=15',
  );
  assert.equal(
    buildReleasesApiUrl('https://github.com/john-mavlonov/restavo.git/'),
    'https://api.github.com/repos/john-mavlonov/restavo/releases?per_page=15',
  );
  assert.equal(
    buildReleasesApiUrl('https://cdn.example.com/releases.json'),
    'https://cdn.example.com/releases.json',
  );
});

test('parseTagsAtomXml extracts release tags, cleaned HTML changelog, and links', () => {
  const sampleAtom = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <entry>
      <id>tag:github.com,2008:Repository/123/v1.2.0</id>
      <updated>2026-12-19T12:00:00Z</updated>
      <link rel="alternate" type="text/html" href="https://github.com/john-mavlonov/restavo/releases/tag/v1.2.0"/>
      <title>v1.2.0</title>
      <content type="html">&lt;p&gt;Added auto-updater&lt;/p&gt;&lt;p&gt;Fixed cart header &amp;amp; slots&lt;/p&gt;</content>
    </entry>
  </feed>`;
  const releases = parseTagsAtomXml(sampleAtom, 'https://github.com/john-mavlonov/restavo');
  assert.equal(releases.length, 1);
  assert.equal(releases[0]?.tagName, 'v1.2.0');
  assert.equal(releases[0]?.name, 'RESTAVO v1.2.0');
  assert.equal(releases[0]?.body, 'Added auto-updater\nFixed cart header & slots');
  assert.equal(releases[0]?.htmlUrl, 'https://github.com/john-mavlonov/restavo/releases/tag/v1.2.0');
  assert.equal(releases[0]?.prerelease, false);
});

test('saveUpdateConfig persists settings, preserves token when omitted, and clears on __clear__', async () => {
  const db = await createPgDatabase({ dataDir: 'memory://' });
  try {
    await runMigrations(db);

    const initial = await loadUpdateConfig(db);
    assert.equal(initial.repoUrl, 'https://github.com/john-mavlonov/Restavo_site');
    assert.equal(initial.autoCheck, true);
    assert.equal(initial.intervalMin, 10);

    const saved = await saveUpdateConfig(db, {
      repoUrl: 'https://github.com/acme/restavo-custom',
      autoCheck: false,
      intervalMin: 30,
      githubToken: 'ghp_secret_123',
    });
    assert.equal(saved.repoUrl, 'https://github.com/acme/restavo-custom');
    assert.equal(saved.autoCheck, false);
    assert.equal(saved.intervalMin, 30);
    assert.equal(saved.githubToken, 'ghp_secret_123');

    // Omitting githubToken preserves existing token
    const kept = await saveUpdateConfig(db, {
      repoUrl: 'https://github.com/acme/restavo-custom',
      autoCheck: true,
      intervalMin: 15,
    });
    assert.equal(kept.githubToken, 'ghp_secret_123');
    assert.equal(kept.autoCheck, true);
    assert.equal(kept.intervalMin, 15);

    // Explicit __clear__ wipes token
    const cleared = await saveUpdateConfig(db, {
      githubToken: '__clear__',
    });
    assert.equal(cleared.githubToken, '');
  } finally {
    await db.close();
  }
});

test('applyUpdate returns manual CLI command when UPDATER_WEBHOOK_URL is not configured', async () => {
  const prevWebhook = process.env.UPDATER_WEBHOOK_URL;
  delete process.env.UPDATER_WEBHOOK_URL;
  try {
    const upd = await applyUpdate({ tag: 'v1.4.0', action: 'update' });
    assert.equal(upd.triggered, false);
    assert.equal(upd.command, 'sudo restavo update v1.4.0');

    const rb = await applyUpdate({ tag: 'v1.3.0', action: 'rollback' });
    assert.equal(rb.triggered, false);
    assert.equal(rb.command, 'sudo restavo rollback v1.3.0');

    // Reject shell injection tags
    const bad = await applyUpdate({ tag: 'v1.0.0; rm -rf /', action: 'update' });
    assert.equal(bad.triggered, false);
    assert.equal(bad.statusCode, 400);

    const prog = await getUpdateProgress();
    assert.equal(prog.webhookEnabled, false);
    assert.equal(prog.status, 'idle');
  } finally {
    if (prevWebhook !== undefined) {
      process.env.UPDATER_WEBHOOK_URL = prevWebhook;
    }
  }
});
