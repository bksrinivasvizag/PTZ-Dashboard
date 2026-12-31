'use strict';
// A real update, from an old version to the one in "dist": found on a page like GitHub's, downloaded, and installed, once
// when the app is closed and once with "Restart now". It replaces the installed PTZ Dashboard, so it only runs on
// GitHub's computers. Before this: npm run build:win or build:mac.
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const asar = require('@electron/asar');
const { _electron } = require('playwright-core');

if (!process.env.GITHUB_ACTIONS) { console.log('This check replaces the installed PTZ Dashboard, so it only runs on GitHub.'); process.exit(1); }

const MAC = process.platform === 'darwin';
const dist = path.join(__dirname, '..', 'dist');
const NEW = require('../package.json').version;
const OLD = '0.0.1';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ptz-update-'));
const home = MAC ? '/Applications/PTZ Dashboard.app' : path.join(process.env.LOCALAPPDATA, 'Programs', 'ptz-dashboard');
const exe = MAC ? path.join(home, 'Contents', 'MacOS', 'PTZ Dashboard') : path.join(home, 'PTZ Dashboard.exe');
const packed = path.join(home, ...(MAC ? ['Contents', 'Resources'] : ['resources']), 'app.asar');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`${new Date().toISOString().slice(11, 19)}  ${t}`);
const installed = () => { try { asar.uncache(packed); return JSON.parse(asar.extractFile(packed, 'package.json')).version; } catch { return null; } };
async function until(what, fn, ms) {
  const end = Date.now() + ms;
  while (!(await fn())) { if (Date.now() > end) throw new Error(`Timed out: ${what}`); await wait(500); }
}
/** Programs that run from the installed app. */
const running = () => (MAC
  ? spawnSync('pgrep', ['-f', exe], { encoding: 'utf8' }).stdout.trim()
  : spawnSync('tasklist', ['/FI', 'IMAGENAME eq PTZ Dashboard.exe', '/NH'], { encoding: 'utf8' }).stdout.match(/PTZ Dashboard/g)?.join() || '');
const endAll = () => (MAC ? spawnSync('pkill', ['-f', exe]) : spawnSync('taskkill', ['/F', '/IM', 'PTZ Dashboard.exe']));

function buildOld() {
  const out = path.join(temp, 'old');
  execFileSync('npx', ['electron-builder', ...(MAC ? ['--mac', 'dir', `--${process.arch}`] : ['--win', '--x64']), '--publish', 'never', `-c.extraMetadata.version=${OLD}`, `-c.directories.output=${out}`], { stdio: 'inherit', shell: !MAC, cwd: path.join(__dirname, '..') });
  return MAC ? path.join(out, fs.readdirSync(out).find((n) => n.startsWith('mac')), 'PTZ Dashboard.app') : path.join(out, `PTZ-Dashboard-Setup-${OLD}.exe`);
}
function installOld(old) {
  if (MAC) { fs.rmSync(home, { recursive: true, force: true }); execFileSync('ditto', [old, home]); } else execFileSync(old, ['/S']);
  assert.equal(installed(), OLD);
}

(async () => {
  // The page with the new version. "damaged" changes one byte of every download.
  let damaged = false;
  const asked = [];
  const server = http.createServer((req, res) => {
    const name = path.basename(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    asked.push(name);
    const file = path.join(dist, name);
    if (!fs.existsSync(file)) { res.statusCode = 404; return res.end(); }
    const data = fs.readFileSync(file);
    if (damaged && /\.(exe|zip)$/.test(name)) data[Math.floor(data.length / 2)] ^= 0xff;
    res.setHeader('Content-Length', data.length);
    res.end(data);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const page = `http://127.0.0.1:${server.address().port}`;

  const open = async () => {
    const app = await _electron.launch({ executablePath: exe, args: [`--user-data-dir=${path.join(temp, 'profile')}`, '--unseen'] });
    const window = await app.firstWindow();
    await window.locator('.app-name').waitFor(); // the screen is ready for the menu
    await app.evaluate(({ app: a }, url) => {
      const u = process.mainModule.require(`${a.getAppPath()}/src/updates.js`).updater;
      if (u.setFeedURL) u.setFeedURL({ provider: 'generic', url: `${url}/latest/download` }); else u.releases = url;
    }, page);
    const look = () => app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.flatMap((m) => m.submenu?.items || []).find((i) => i.label === 'Check for a new version').click());
    return { app, window, look, offer: window.getByRole('button', { name: `Update to version ${NEW}` }) };
  };

  say(`building version ${OLD}`);
  const old = buildOld();

  say('a damaged download is not installed');
  installOld(old);
  damaged = true;
  let a = await open();
  await a.look();
  await a.window.getByRole('dialog').getByText(/did not work/).waitFor({ timeout: 90000 });
  assert.equal(await a.offer.count(), 0);
  await a.app.close(); await until('closed', () => !running(), 20000); await wait(4000);
  assert.equal(installed(), OLD);

  say('installed when the app is closed');
  damaged = false;
  a = await open();
  await a.look();
  await a.offer.waitFor({ timeout: 120000 });
  assert.equal(installed(), OLD, 'nothing is replaced while the app is open');
  await a.app.close();
  await until('the new version is there', () => installed() === NEW, 120000);
  await wait(5000);
  assert.equal(running(), '', 'the app stays closed');

  say('the new version opens, and says that it is the newest');
  a = await open();
  assert.equal(await a.app.evaluate(({ app }) => app.getVersion()), NEW);
  await a.look();
  await a.window.getByRole('dialog', { name: `PTZ Dashboard ${NEW}` }).getByText('This is the newest version.').waitFor({ timeout: 30000 });
  await a.app.close(); await until('closed', () => !running(), 20000);

  say('Restart now');
  installOld(old);
  a = await open();
  await a.look();
  await a.offer.waitFor({ timeout: 120000 });
  await a.window.getByRole('button', { name: 'Restart now' }).click();
  await until('the new version is there', () => installed() === NEW, 120000);
  await until('the app opens again', () => running(), 60000);
  await wait(5000);
  assert.ok(running(), 'the app stays open');
  if (MAC) execFileSync('codesign', ['--verify', '--deep', '--strict', home]);
  endAll();

  say(`all good; asked for: ${[...new Set(asked)].join(', ')}`);
  process.exit(0);
})().catch((e) => { console.error(e); endAll(); process.exit(1); });
