'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const updates = require('../src/main/updates');

test('comparaison des versions', () => {
  assert.equal(updates.isNewer('v1.0.1', '1.0.0'), true);
  assert.equal(updates.isNewer('1.10.0', '1.9.9'), true);
  assert.equal(updates.isNewer('1.0.0', '1.0.0'), false);
  assert.equal(updates.isNewer('0.9.0', '1.0.0'), false);
  assert.equal(updates.isNewer('nimporte', '1.0.0'), false);
  assert.deepEqual(updates.parseVersion('v2.3.4'), [2, 3, 4]);
});

test('empreinte lue dans SHA256SUMS.txt', () => {
  const sums = `${'a'.repeat(64)}  Renbook-Player-Setup-1.1.0.exe\r\n${'b'.repeat(64)} *Renbook-Player-Portable-1.1.0.exe\n`;
  assert.equal(updates.checksumFor(sums, 'Renbook-Player-Setup-1.1.0.exe'), 'a'.repeat(64));
  assert.equal(updates.checksumFor(sums, 'Renbook-Player-Portable-1.1.0.exe'), 'b'.repeat(64));
  assert.equal(updates.checksumFor(sums, 'autre.exe'), null);
});

function fakeGithub(installer, sumsText, tag = 'v1.1.0') {
  return async (url) => {
    if (url.includes('/releases/latest')) {
      return Response.json({
        tag_name: tag, body: '- Nouvelle fonction', html_url: 'https://github.com/x/y/releases/tag/v1.1.0',
        assets: [
          { name: 'Renbook-Player-Setup-1.1.0.exe', browser_download_url: 'https://dl/setup.exe', size: installer.length },
          { name: 'SHA256SUMS.txt', browser_download_url: 'https://dl/sums.txt', size: 100 }
        ]
      });
    }
    if (url.endsWith('sums.txt')) return new Response(sumsText);
    if (url.endsWith('setup.exe')) return new Response(new Blob([installer]).stream(), { headers: { 'content-length': String(installer.length) } });
    return new Response('', { status: 404 });
  };
}

test('nouvelle version : notes, installateur téléchargé et vérifié', async () => {
  const installer = Buffer.alloc(200000, 3);
  const hash = crypto.createHash('sha256').update(installer).digest('hex');
  const fetchImpl = fakeGithub(installer, `${hash}  Renbook-Player-Setup-1.1.0.exe\n`);
  const update = await updates.checkLatest({ currentVersion: '1.0.0', fetchImpl });
  assert.equal(update.available, true);
  assert.equal(update.version, '1.1.0');
  assert.equal(update.notes, '- Nouvelle fonction');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renbook-maj-'));
  const steps = [];
  const file = await updates.downloadInstaller(update, { dir, fetchImpl, onProgress: (p) => steps.push(p) });
  assert.equal(updates.sha256File(file), hash);
  assert.equal(steps[steps.length - 1], 1);
});

test('installateur modifié : refusé et effacé', async () => {
  const installer = Buffer.alloc(1000, 1);
  const fetchImpl = fakeGithub(installer, `${'0'.repeat(64)}  Renbook-Player-Setup-1.1.0.exe\n`);
  const update = await updates.checkLatest({ currentVersion: '1.0.0', fetchImpl });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renbook-maj-'));
  await assert.rejects(updates.downloadInstaller(update, { dir, fetchImpl }), /checksum/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('déjà à jour', async () => {
  const fetchImpl = fakeGithub(Buffer.alloc(1), '', 'v1.0.0');
  const update = await updates.checkLatest({ currentVersion: '1.0.0', fetchImpl });
  assert.equal(update.available, false);
});
