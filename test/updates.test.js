'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createUpdates, MacUpdater, readFeed, newer } = require('../src/updates');

/** electron-updater, as far as the app uses it. */
function fakeUpdater(more = {}) {
  const u = new EventEmitter();
  u.did = [];
  Object.assign(u, { checkForUpdates: () => u.did.push('check'), downloadUpdate: () => u.did.push('download'), quitAndInstall: () => u.did.push('restart') }, more);
  return u;
}
function setup({ auto = true, updater = fakeUpdater() } = {}) {
  const seen = [];
  const saved = [];
  const updates = createUpdates({ updater, version: '1.0.0', auto, saveAuto: (on) => saved.push(on), onChange: (s) => seen.push(s.asked ? `${s.status}, asked` : s.status) });
  return { updater, updates, seen, saved };
}

test('a new version is downloaded by itself, and installed at closing or when asked', () => {
  const { updater, updates, seen } = setup();
  assert.equal(updater.autoDownload, false);
  updates.check();
  updates.check(); // a second one while the first is running does nothing
  updater.emit('update-available', { version: '1.1.0' });
  updates.restart(); // not ready yet
  updater.emit('update-downloaded', { version: '1.1.0' });
  assert.deepEqual(seen, ['checking', 'available', 'downloading', 'ready']);
  assert.deepEqual(updater.did, ['check', 'download']);
  assert.equal(updater.autoInstallOnAppQuit, true);
  updater.emit('error', new Error('later'));
  assert.deepEqual([updates.state().status, updates.state().next, updates.state().asked], ['ready', '1.1.0', false]);
  updates.restart();
  assert.equal(updater.did.at(-1), 'restart');
});

test('without internet an automatic check stays quiet, and one that was asked for says so', () => {
  const { updater, updates, seen } = setup();
  updates.check(); updater.emit('error', new Error('offline'));
  updates.check(true); updater.emit('error', new Error('offline'));
  updates.check(); updater.emit('error', new Error('offline'));
  updates.check(true); updater.emit('update-not-available', { version: '1.0.0' });
  assert.deepEqual(seen, ['checking', 'idle', 'checking, asked', 'error, asked', 'checking', 'idle', 'checking, asked', 'latest, asked']);
});

test('with automatic updates off, only a check that was asked for downloads and installs', () => {
  const { updater, updates, saved } = setup({ auto: false });
  assert.equal(updater.autoInstallOnAppQuit, false);
  updates.check(true); updater.emit('update-available', { version: '1.1.0' });
  assert.deepEqual(updater.did, ['check', 'download']);
  assert.equal(updater.autoInstallOnAppQuit, true);
  updates.setAuto(false);
  assert.deepEqual([saved, updater.autoInstallOnAppQuit, updates.state().asked], [[false], false, false]);
});

test('a copy that cannot replace itself only says that there is a new version', () => {
  const { updater, updates } = setup({ updater: fakeUpdater({ canInstall: false }) });
  updates.check(); updater.emit('update-available', { version: '1.1.0' });
  assert.deepEqual([updates.state().status, updates.state().manual, updater.did.join()], ['available', true, 'check']);
});

test('version numbers and the list of files', () => {
  assert.ok(newer('1.10.0', '1.9.9') && newer('0.6.1', '0.6.0') && newer('1.0.0', '0.9.9'));
  assert.ok(!newer('0.6.0', '0.6.0') && !newer('0.5.9', '0.6.0') && !newer('0.6', '0.6.0'));
  const feed = 'version: 1.2.3\nfiles:\n  - url: App-1.2.3-x64.zip\n    sha512: aa/+==\n    size: 11\n    blockMapSize: 3\n  - url: App-1.2.3-arm64.zip\n    sha512: bb/+==\n    size: 22\n  - url: App-1.2.3-arm64.dmg\n    sha512: cc==\n    size: 33\npath: App-1.2.3-x64.zip\n';
  assert.deepEqual(readFeed(feed, 'arm64'), { version: '1.2.3', file: { name: 'App-1.2.3-arm64.zip', sha512: 'bb/+==', size: 22 } });
  assert.equal(readFeed(feed, 'x64').file.size, 11);
  assert.throws(() => readFeed(feed.replaceAll('.zip', '.dmg'), 'arm64'), /not complete/);
  assert.throws(() => readFeed(feed.replaceAll('1.2.3-arm64.zip', '../../arm64.zip'), 'arm64'), /not complete/);
  assert.throws(() => readFeed('Not Found', 'arm64'), /not complete/);
});

/** A releases page with one new version, and a Mac whose programs are simulated. */
async function mac(fn, { version = '2.0.0', content = Buffer.alloc(300000, 7), change = {}, signed = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ptz-update-'));
  const asked = [];
  const sha512 = createHash('sha512').update(content).digest('base64');
  const server = http.createServer((req, res) => {
    asked.push(req.url);
    if (req.url === '/latest/download/latest-mac.yml') return res.end(`version: ${version}\nfiles:\n  - url: App-${version}-arm64.zip\n    sha512: ${change.sha512 || sha512}\n    size: ${change.size || content.length}\n`);
    if (req.url === `/download/v${version}/App-${version}-arm64.zip`) return res.end(content);
    res.statusCode = 404; res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const bundle = path.join(dir, 'Applications', 'App.app');
  fs.mkdirSync(bundle, { recursive: true });
  const run = async (program, args) => {
    const name = path.basename(program);
    if (name === 'ditto') return void fs.mkdirSync(path.join(args.at(-1), 'App.app'));
    if (name === 'plutil') return args.includes('CFBundleIdentifier') ? 'org.app' : version;
    if (name === 'codesign' && !signed) throw new Error('not signed');
    return '';
  };
  const work = path.join(dir, 'work');
  const make = (more) => {
    const u = new MacUpdater({ version: '1.0.0', bundle, work, fetch, quit() {}, arch: 'arm64', run, releases: `http://127.0.0.1:${server.address().port}`, ...more });
    u.did = [];
    for (const e of ['update-available', 'update-not-available', 'update-downloaded', 'error']) u.on(e, (x) => u.did.push(e === 'error' ? x.message : e));
    return u;
  };
  try { await fn({ make, work, asked, bundle }); } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}

test('Mac: the new version is downloaded, checked and kept until the app closes', () => mac(async ({ make, work, asked }) => {
  const u = make();
  assert.equal(u.canInstall, true);
  await u.checkForUpdates(); await u.downloadUpdate();
  assert.deepEqual([u.did, u.ready], [['update-available', 'update-downloaded'], true]);
  assert.deepEqual(fs.readdirSync(work), ['next.app'], 'the .zip is removed');
  const again = make();
  await again.checkForUpdates(); await again.downloadUpdate();
  assert.equal(again.ready, true);
  assert.equal(asked.filter((a) => a.endsWith('.zip')).length, 1, 'not downloaded a second time');
}));

test('Mac: the same or an older version is not an update', async () => {
  for (const version of ['1.0.0', '0.9.0']) await mac(async ({ make }) => { const u = make(); await u.checkForUpdates(); assert.deepEqual(u.did, ['update-not-available']); }, { version });
});

test('Mac: a damaged, incomplete or unsigned download is not used', async () => {
  for (const o of [{ change: { sha512: 'AAAA' } }, { change: { size: 300001 } }, { change: { size: 5 } }, { signed: false }]) {
    await mac(async ({ make }) => { const u = make(); await u.checkForUpdates(); await u.downloadUpdate(); assert.deepEqual([u.did.length, u.ready], [2, false]); assert.match(u.did[1], /damaged|not complete/); }, o);
  }
});

test('Mac: no page, and copies that cannot be replaced', () => mac(async ({ make, work, bundle }) => {
  const lost = make({ releases: 'http://127.0.0.1:9' });
  await lost.checkForUpdates();
  assert.equal(lost.did.length, 1);
  for (const b of ['/Volumes/PTZ Dashboard/App.app', '/private/var/folders/x/AppTranslocation/y/d/App.app', path.join(bundle, 'missing.app'), path.dirname(bundle)]) assert.equal(make({ bundle: b }).canInstall, false, b);
  fs.mkdirSync(work, { recursive: true }); fs.writeFileSync(path.join(work, 'failed'), '1');
  assert.equal(make().canInstall, false, 'after a failed try, only the download page is offered');
  assert.equal(make().canInstall, true, 'and the next start tries again');
}));
