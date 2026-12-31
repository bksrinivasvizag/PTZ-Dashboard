'use strict';
// Shared by the app checks: opens the real app with an empty, temporary profile.
// Every check takes the same arguments: [folder for screenshots] [path to a built app]
const { _electron } = require('playwright-core');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const [, , shots, built] = process.argv;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await wait(50);
  }
}
const box = async (l) => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };

const results = [];
/** Pass the profile of an earlier app to open it again with the same list. */
async function openApp(profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ptz-app-'))) {
  const app = await _electron.launch({ executablePath: built || require('electron'), args: [...(built ? [] : [path.join(__dirname, '..')]), `--user-data-dir=${profile}`, '--unseen', ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : [])] });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/401|net::ERR|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.setDefaultTimeout(6000);
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const step = async (name, fn) => {
    try { await fn(); results.push(`PASS ${name}`); } catch (e) { results.push(`FAIL ${name}: ${e.message.split('\n').slice(0, 3).join(' ')}`); await shot(`fail-${results.length}`); await page.mouse.up().catch(() => {}); await page.keyboard.press('Escape').catch(() => {}); }
  };
  const button = (name, root = page) => root.getByRole('button', { name, exact: true });
  /** What the next scans find, one list per scan; the last one repeats. Returns how many scans the previous lists answered. */
  const setDiscover = (lists, ms = 300) => app.evaluate(({ app: a }, [l, delay]) => {
    const d = process.mainModule.require(`${a.getAppPath()}/src/discover.js`);
    const before = globalThis.scans;
    globalThis.scans = 0;
    d.findCameras = async () => { const found = l[Math.min(globalThis.scans++, l.length - 1)]; await new Promise((r) => setTimeout(r, delay)); return found; };
    return before;
  }, [lists, ms]);
  const setScanEvery = (ms) => app.evaluate(({ app: a }, v) => { const d = process.mainModule.require(`${a.getAppPath()}/src/discover.js`); const old = d.SCAN_EVERY_MS; d.SCAN_EVERY_MS = v; return old; }, ms);
  /** Clicks a line in the app's menu. */
  const menu = (label) => app.evaluate(({ Menu }, l) => { const item = Menu.getApplicationMenu().items.flatMap((m) => m.submenu?.items || []).find((i) => i.label === l); item.click(); return item.checked; }, label);
  /** What the releases page answers from now on: a version, null for nothing new, or false for no internet. Nothing is downloaded. */
  const setUpdate = (version) => app.evaluate(({ app: a }, v) => {
    const u = process.mainModule.require(`${a.getAppPath()}/src/updates.js`).updater;
    globalThis.did = [];
    u.checkForUpdates = () => (v ? u.emit('update-available', { version: v }) : v === null ? u.emit('update-not-available', {}) : u.emit('error', new Error('offline')));
    u.downloadUpdate = () => u.emit('update-downloaded', { version: v });
    u.quitAndInstall = () => globalThis.did.push('restart');
  }, version);
  /** As if the app had looked by itself. */
  const findUpdate = () => app.evaluate(({ app: a }) => { process.mainModule.require(`${a.getAppPath()}/src/updates.js`).updater.checkForUpdates(); });
  /** The file that the next windows for saving or opening a file answer with, or null for Cancel. */
  const setFile = (file) => app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: !f, filePath: f }); dialog.showOpenDialog = async () => ({ canceled: !f, filePaths: f ? [f] : [] }); }, file);
  const finish = async () => {
    if (errors.length) results.push(`FAIL messages from the screen: ${[...new Set(errors)].join(' | ')}`);
    console.log(results.join('\n'));
    await app.close().catch(() => {});
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
  };
  return { app, page, profile, step, shot, button, dialog: page.getByRole('dialog'), nav: page.getByRole('navigation'), setDiscover, setScanEvery, menu, setUpdate, findUpdate, setFile, finish };
}

module.exports = { openApp, until, wait, box, results };
