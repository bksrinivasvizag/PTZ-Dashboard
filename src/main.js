'use strict';
const { app, BrowserWindow, WebContentsView, ipcMain, clipboard, dialog, Menu, nativeImage, net, safeStorage, screen, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { CameraClient, parseAddress } = require('./camera');
const { Store } = require('./store');
const { ownKey } = require('./own-key');
const backup = require('./backup');
const discover = require('./discover');
const { Pictures } = require('./pictures');
const { Remote, networks, newKey } = require('./remote');
const qrcode = require('qrcode-generator');
const { createUpdates, makeUpdater, RELEASES } = require('./updates');

const FAST_MS = 1000; // the camera that is open
const SLOW_MS = 3000; // every other camera
const FULL_EVERY = 5; // presets and model are read on every fifth check
const HOLD_MS = 1500; // a held button must keep reporting, or the camera is stopped

let win = null;
let store = null;
let updates = null;
let canonView = null;
let canonCam = null;
let activeCam = null;
let quitting = false;
const live = new Map(); // camera id -> { client, status, timer, checks, hold }

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

// Windows encrypts the camera passwords and never asks. A Mac asks for the Mac's password before the app may use its key
// in the Keychain, so there the app has its own key, and the Keychain is used only to take over logins from before 0.3.2.
const system = {
  encrypt: async (t) => ((await safeStorage.isAsyncEncryptionAvailable()) ? (await safeStorage.encryptStringAsync(t)).toString('base64') : null),
  decrypt: async (t) => (await safeStorage.decryptStringAsync(Buffer.from(t, 'base64'))).result
};
const explain = (id, e) => (e.code === 'login' && store.locked.has(id) ? 'The saved login of this camera is not unlocked yet.' : e.message);
let unlocking = false; // shown on the screen when it takes more than a moment
async function unlockLogins() {
  const slow = setTimeout(() => { unlocking = true; toScreen('unlocking', true); }, 1500);
  await store.unlock();
  clearTimeout(slow);
  unlocking = false;
  toScreen('unlocking', false);
  syncConnections();
}

const toScreen = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };
const configChanged = () => { toScreen('config', store.view()); remote.send('config', phoneConfig()); };

// ---- What the app is told to remember, apart from the cameras ----
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function settings() { try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) || {}; } catch { return {}; } } // never changed
const keepSettings = (more) => fs.writeFileSync(settingsFile(), JSON.stringify({ ...settings(), ...more }), { mode: 0o600 });

// ---- Camera connections ----
function connect(cam) {
  const login = store.login(cam.id) || {};
  const entry = { client: new CameraClient({ address: cam.address, ...login }), status: { id: cam.id, online: null, error: null, needLogin: false, state: null }, checks: 0, timer: null, hold: null };
  live.set(cam.id, entry);
  check(cam.id);
}

function disconnect(id) {
  const e = live.get(id);
  if (!e) return;
  live.delete(id);
  pictures.drop(id);
  clearTimeout(e.timer);
  if (e.hold) { clearTimeout(e.hold); e.client.stopAll().finally(() => e.client.close()); } else e.client.close();
}

async function check(id, forceFull = false) {
  const e = live.get(id);
  if (!e || quitting) return;
  clearTimeout(e.timer);
  const full = forceFull || !e.status.online || e.checks++ % FULL_EVERY === 0;
  let next;
  try {
    const state = await e.client.refresh(full);
    next = { online: true, error: null, help: null, needLogin: false, state };
  } catch (err) {
    next = { online: false, error: explain(id, err), help: err.help || null, needLogin: err.code === 'login', state: e.status.state };
  }
  if (live.get(id) !== e) return;
  Object.assign(e.status, next);
  if (next.online && store.setModel(id, next.state.model)) configChanged();
  toScreen('status', e.status);
  statusToPhones(e);
  clearTimeout(e.timer);
  e.timer = setTimeout(() => check(id), id === activeCam || remote.watches(id) ? FAST_MS : SLOW_MS);
}

function syncConnections() {
  const cams = store.data.cams;
  for (const id of [...live.keys()]) if (!cams.some((c) => c.id === id)) disconnect(id);
  for (const cam of cams) {
    const e = live.get(cam.id);
    const login = store.login(cam.id) || {};
    const a = parseAddress(cam.address);
    if (e && e.client.host === a.host && e.client.port === a.port && e.client.username === (login.username || '') && e.client.password === (login.password || '')) continue;
    disconnect(cam.id);
    connect(cam);
  }
}

// A held movement button repeats every half second. If that stops (the window froze, closed or lost
// focus), the camera is told to stop.
const HELD = new Set(['move', 'zoom', 'focus']);
const SCREEN = 'screen'; // who holds the button: the window, or the id of a phone
function watchHold(e, name, args, by) {
  const moving = HELD.has(name) && (args.x || args.y || args.dir);
  if (moving) {
    clearTimeout(e.hold);
    e.holder = by;
    e.hold = setTimeout(() => { e.hold = null; e.client.stopAll(); }, HOLD_MS);
  } else if (name === 'stopMove' || HELD.has(name)) { clearTimeout(e.hold); e.hold = null; }
}

/** Stops what is held in the window, or by everyone. */
async function stopHeld(everyone) {
  await Promise.all([...live.values()].filter((e) => e.hold && (everyone === true || e.holder === SCREEN)).map((e) => { clearTimeout(e.hold); e.hold = null; return e.client.stopAll(); }));
}

// ---- Looking for cameras: when the app opens, every 10 minutes, and when asked ----
const scan = { running: false, at: null, found: [] };
let scanning = null;
let scanTimer = null;
function scanNow() {
  scanning ??= (async () => {
    clearTimeout(scanTimer);
    scan.running = true;
    toScreen('scan', scan);
    try {
      scan.found = await discover.findCameras({ again: scan.found.map((f) => f.address) });
      scan.at = Date.now();
      return scan.found;
    } finally {
      scan.running = false;
      scanning = null;
      toScreen('scan', scan);
      scanTimer = setTimeout(() => scanNow().catch(() => {}), discover.SCAN_EVERY_MS);
    }
  })();
  return scanning;
}

// ---- Canon's own page, shown inside the window ----
function hideCanon() {
  if (canonView && win && !win.isDestroyed()) win.contentView.removeChildView(canonView);
  canonView?.webContents.close();
  canonView = null;
  canonCam = null;
}

function guardPage(contents, host) {
  const same = (url) => { try { return new URL(url).hostname === host; } catch { return false; } };
  const block = (event, url) => { if (!same(url || event.url)) event.preventDefault(); };
  contents.on('will-navigate', block);
  contents.on('will-redirect', block);
  contents.setWindowOpenHandler(({ url }) => (same(url) || url === 'about:blank'
    ? { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } } }
    : { action: 'deny' }));
  contents.on('did-create-window', (child) => guardPage(child.webContents, host));
}

function showCanon(id, bounds) {
  const cam = store.data.cams.find((c) => c.id === id);
  if (!cam || !win) return;
  const box = Object.fromEntries(['x', 'y', 'width', 'height'].map((k) => [k, Math.max(0, Math.round((Number(bounds?.[k]) || 0) * win.webContents.getZoomFactor()))]));
  if (canonCam !== id) {
    hideCanon();
    canonCam = id;
    const { host, port } = parseAddress(cam.address);
    canonView = new WebContentsView({ webPreferences: { partition: 'persist:canon', sandbox: true, contextIsolation: true, nodeIntegration: false } });
    guardPage(canonView.webContents, host);
    canonView.webContents.on('did-fail-load', (_e, code, _d, _u, main) => {
      if (main && code !== -3 && canonCam === id) { hideCanon(); toScreen('canon-failed', id); }
    });
    win.contentView.addChildView(canonView);
    canonView.webContents.loadURL(`http://${host}:${port}/`).catch(() => {});
  }
  canonView.setBounds(box);
}

// ---- Logins ----
// Chromium never asks for a login on a picture from another address, so the saved login is attached here.
function attachPictureLogins() {
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['http://*/-wvhttp-01-/video.cgi*'] }, (details, done) => {
    const url = new URL(details.url);
    const port = Number(url.port) || 80;
    const e = [...live.values()].find((x) => x.client.host === url.hostname && x.client.port === port);
    const auth = e && details.webContentsId === win?.webContents.id ? e.client.authHeader(url.pathname + url.search) : null;
    done({ requestHeaders: auth ? { ...details.requestHeaders, Authorization: auth } : details.requestHeaders });
  });
}

// Canon's own page does ask.
const loginTries = new Map();
app.on('login', (event, contents, details, auth, callback) => {
  event.preventDefault();
  const cam = store?.data.cams.find((c) => { const a = parseAddress(c.address); return a.host === auth.host && a.port === auth.port; });
  const login = cam && !auth.isProxy ? store.login(cam.id) : null;
  const key = `${contents?.id}|${auth.host}|${auth.port}|${details.url}`;
  const now = Date.now();
  const recent = (loginTries.get(key) || []).filter((t) => now - t < 5000);
  if (!login || recent.length >= 2) {
    callback();
    if (cam) toScreen('need-login', cam.id);
    return;
  }
  loginTries.set(key, [...recent, now]);
  callback(login.username, login.password);
});

// ---- Requests from the screen ----
const fromScreen = (event) => win && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame;
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!fromScreen(event)) return { ok: false, error: 'Not allowed.' };
    try { return { ok: true, value: await fn(...args) }; } catch (e) { return { ok: false, error: e.message || 'Something went wrong.', code: e.code, help: e.help }; }
  });
}
const changed = (fn) => (...args) => { const value = fn(...args); syncConnections(); configChanged(); return value; };

handle('start', () => ({ config: store.view(), status: [...live.values()].map((e) => e.status), problem: store.problem, scan, unlocking, update: updates.state(), phone: phoneState() }));
handle('camera:save', changed((input) => store.saveCamera(input)));
handle('camera:remove', changed((id) => { if (canonCam === id) hideCanon(); store.removeCamera(id); }));
handle('camera:order', changed((id, dir) => store.moveCamera(id, dir)));
handle('hall:save', changed((hall) => store.saveHall(hall)));
handle('hall:remove', changed((id) => store.removeHall(id)));
handle('camera:retry', (id) => check(id, true));
handle('camera:active', (id) => { activeCam = live.has(id) ? id : null; if (activeCam) check(activeCam, true); });
handle('camera:test', async (address) => {
  const client = new CameraClient({ address });
  try { return { model: (await client.refresh()).model }; } catch (e) {
    if (e.code === 'login') return { model: '', needLogin: true };
    throw e;
  } finally { client.close(); }
});
handle('camera:find', scanNow);
/** `by` is the window or a phone. */
async function command(by, id, name, args = {}) {
  const e = live.get(id);
  if (!e) throw new Error('That camera is not in the list.');
  watchHold(e, name, args, by);
  const saving = name === 'savePreset';
  let slot;
  try {
    // Another computer may have saved a preset since the last look, so look again first.
    if (saving) slot = args.n ?? (await e.client.refresh()).freeSlot;
    await e.client.send(name, args);
  } catch (err) { err.message = explain(id, err); throw err; }
  if (!HELD.has(name)) { clearTimeout(e.timer); e.timer = setTimeout(() => check(id, saving), 200); }
  return slot; // the number of the preset that was saved
}
handle('camera:send', (...args) => command(SCREEN, ...args));
handle('stop-all', () => stopHeld());
handle('canon:show', showCanon);
handle('canon:hide', hideCanon);
handle('update:restart', async () => { await lastWords(); updates.restart(); });
handle('update:page', () => shell.openExternal(`${RELEASES}/latest`));
handle('update:check', () => updates.check(true));
handle('update:auto', (on) => setAutoUpdate(on === true));

// ---- Phones: a page that this app serves (remote.js). It gets no addresses and no logins. ----
let speeds = null; // what Slow, Medium and Fast mean, as set in the window
let phoneError = '';
let phonePort = null;
const phoneConfig = () => ({ halls: store.data.halls, cams: store.data.cams.map(({ id, name, hall }) => ({ id, name, hall })), speeds });
const phoneStatus = ({ status: { id, online, needLogin, state } }) => ({ id, online, needLogin, state });
/** Only what is new, because a list of presets is long. */
function statusToPhones(e) {
  if (!remote.phones.size) { e.told = null; return; }
  const now = phoneStatus(e), text = JSON.stringify(now);
  if (text !== e.told) { e.told = text; remote.send('status', now); }
}
const pictures = new Pictures({
  open: (id, take, ended) => live.get(id)?.client.live(take, ended),
  shrink(jpeg, width) { const image = nativeImage.createFromBuffer(jpeg); return image.isEmpty() ? jpeg : image.resize({ width, quality: 'good' }).toJPEG(75); }
});
const remote = new Remote({
  host: app.commandLine.hasSwitch('unseen') ? '127.0.0.1' : '0.0.0.0', // the app check stays inside this computer
  start: () => ({ config: phoneConfig(), status: [...live.values()].map(phoneStatus) }),
  picture: async (id, width, from) => (live.get(id)?.status.online ? pictures.get(id, width, from) : null),
  calls: {
    'camera:send': (phone, ...args) => command(phone.id, ...args),
    'camera:retry': (_phone, id) => check(id, true),
    'camera:active': (phone, id) => { phone.active = live.has(id) ? id : null; if (phone.active) check(id, true); }
  },
  changed: () => toScreen('phone', phoneState())
});

function phoneNetwork() {
  const list = UNSEEN ? [{ id: 'test', name: 'Network', address: '127.0.0.1' }] : networks();
  const { network, key } = settings().phone || {};
  const now = list.find((n) => n.id === network) || list[0];
  return { list, now, link: phonePort && now ? `http://${now.address}:${phonePort}/?k=${key}` : null };
}
/** The code as one drawing of squares, for a box of `size` by `size`. */
function qr(text) {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const size = code.getModuleCount(), at = [...Array(size).keys()];
  return { size, path: at.flatMap((y) => at.filter((x) => code.isDark(y, x)).map((x) => `M${x} ${y}h1v1h-1z`)).join('') };
}
function phoneState() {
  const { list, now, link } = phoneNetwork();
  return { on: phonePort !== null, error: phoneError, phones: remote.phones.size, networks: list, network: now?.id, qr: link && qr(link) };
}
async function startPhones() {
  const p = settings().phone;
  phoneError = '';
  phonePort = null;
  if (p?.on) try { phonePort = await remote.open(p.key, p.port); } catch (e) { phoneError = e.message; }
  else await remote.close();
  // The first port is kept, so that a link saved on a phone goes on working.
  if (phonePort && !p.port) keepSettings({ phone: { ...p, port: phonePort } });
  toScreen('phone', phoneState());
}
handle('phone:get', phoneState);
handle('phone:set', async ({ on, network, renew } = {}) => {
  const p = { ...settings().phone };
  if (typeof network === 'string') p.network = network;
  if (typeof on === 'boolean') p.on = on;
  if (renew || !p.key) p.key = newKey();
  keepSettings({ phone: p });
  if (typeof on === 'boolean' || renew) await startPhones();
  return phoneState();
});
handle('phone:copy', () => { const { link } = phoneNetwork(); if (link) clipboard.writeText(link); });
handle('speeds', (v) => { speeds = v; remote.send('config', phoneConfig()); });

// ---- Backup, and copying the camera list between computers ----
const LIST_FILES = [{ name: 'PTZ Dashboard file', extensions: ['json'] }];
async function exportList() {
  const { canceled, filePath } = await dialog.showSaveDialog(win, { title: 'Save camera list', defaultPath: 'PTZ camera list.json', filters: LIST_FILES });
  if (!canceled) fs.writeFileSync(filePath, store.exportText());
}
/** `view` is how the screen is set up: speeds, layouts and sizes. */
async function saveBackup(password, view) {
  const { data, without } = store.backup();
  const locked = await backup.lock({ ...data, view }, password);
  const d = new Date(), day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const { canceled, filePath } = await dialog.showSaveDialog(win, { title: 'Save backup', defaultPath: path.join(app.getPath('documents'), `PTZ Dashboard backup ${day}.json`), filters: LIST_FILES });
  if (canceled) return null;
  try { fs.writeFileSync(filePath, locked, { mode: 0o600 }); } catch (e) { throw new Error(`The backup could not be saved there (${e.code}). Choose another folder.`); }
  return { cams: data.cams.length, without };
}
let chosenFile = null; // what is in the file that was chosen last
async function chooseBackup() {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { title: 'Restore a backup or camera list', properties: ['openFile'], filters: LIST_FILES });
  if (canceled) return null;
  const text = fs.readFileSync(filePaths[0], 'utf8');
  const locked = backup.isBackup(text);
  const cams = locked ? null : store.readText(text).cams.length; // refuses any other file
  chosenFile = { text, locked };
  return { name: path.basename(filePaths[0]), locked, cams };
}
async function restoreBackup(password) {
  if (!chosenFile) throw new Error('Choose a file first.');
  const { text, locked } = chosenFile;
  const data = locked ? await backup.unlock(text, password) : null;
  hideCanon();
  if (locked) store.restore(data); else store.importText(text);
  chosenFile = null;
  syncConnections();
  configChanged();
  return { cams: store.data.cams.length, view: data?.view || null };
}
handle('backup:save', saveBackup);
handle('backup:choose', chooseBackup);
handle('backup:restore', restoreBackup);

// ---- New versions ----
function startUpdates() {
  const auto = settings().autoUpdate !== false;
  updates = createUpdates({ updater: makeUpdater({ app, net }), version: app.getVersion(), auto, saveAuto: (on) => keepSettings({ autoUpdate: on }), onChange: (state) => toScreen('update', state) });
  if (!UNSEEN) updates.start();
}
function setAutoUpdate(on) {
  updates.setAuto(on);
  Menu.getApplicationMenu().getMenuItemById('auto-update').checked = on;
}

function buildMenu() {
  const mac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      { label: 'Phone control…', click: () => toScreen('phone-open') },
      { type: 'separator' },
      { label: 'Back up…', click: () => toScreen('backup-open', 'save') },
      { label: 'Restore a backup or camera list…', click: () => toScreen('backup-open', 'restore') },
      { type: 'separator' },
      { label: 'Save camera list without logins…', click: exportList },
      { type: 'separator' },
      mac ? { role: 'close' } : { role: 'quit', label: 'Exit' }
    ] },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'toggleDevTools' }] },
    { role: 'windowMenu' },
    { role: 'help', submenu: [
      { label: `Version ${app.getVersion()}`, enabled: false },
      { label: 'Check for a new version', click: () => { toScreen('update-open'); updates.check(true); } },
      { id: 'auto-update', label: 'Install new versions automatically', type: 'checkbox', checked: updates.state().auto, click: (item) => setAutoUpdate(item.checked) }
    ] }
  ]));
}

// For the app check on a computer that is in use: nothing shows on its screen and no focus is taken.
const UNSEEN = app.commandLine.hasSwitch('unseen');
if (UNSEEN) app.setActivationPolicy?.('accessory');

// The window opens where it was left and as large as it was, if that is still on a screen.
const windowFile = () => path.join(app.getPath('userData'), 'window.json');
function lastWindow() {
  try {
    const { bounds, maximized } = JSON.parse(fs.readFileSync(windowFile(), 'utf8'));
    const area = screen.getDisplayMatching(bounds).workArea;
    const fit = (at, size, from, room) => { const s = Math.min(size, room); return [Math.min(Math.max(at, from), from + room - s), s]; };
    const [x, width] = fit(bounds.x, bounds.width, area.x, area.width);
    const [y, height] = fit(bounds.y, bounds.height, area.y, area.height);
    return { bounds: { x, y, width, height }, maximized: maximized === true };
  } catch { return { bounds: { width: 1440, height: 940 }, maximized: false }; }
}
function keepWindow() {
  try { fs.writeFileSync(windowFile(), JSON.stringify({ bounds: win.getNormalBounds(), maximized: win.isMaximized() })); } catch { /* it then opens at the usual size */ }
}

function createWindow() {
  const last = lastWindow();
  win = new BrowserWindow({
    ...last.bounds, minWidth: 780, minHeight: 520, backgroundColor: '#15181B', show: false, title: 'PTZ Dashboard', enableLargerThanScreen: UNSEEN, // the check also tries sizes that a small Mac screen does not have
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false }
  });
  if (UNSEEN) { win.setSkipTaskbar(true); win.setOpacity(0); win.setIgnoreMouseEvents(true); } else if (last.maximized) win.maximize();
  win.once('ready-to-show', () => (UNSEEN ? win.showInactive() : win.show()));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) { hideCanon(); stopHeld(); } });
  win.webContents.on('render-process-gone', () => { stopHeld(); if (!quitting) win.webContents.reload(); });
  win.on('blur', () => stopHeld());
  win.on('close', keepWindow);
  win.on('closed', () => { stopHeld(); canonView = null; canonCam = null; win = null; });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  const inData = (name) => path.join(app.getPath('userData'), name);
  store = new Store(inData('cameras.json'), process.platform === 'darwin' ? ownKey(inData('logins.key'), system) : system);
  attachPictureLogins();
  startUpdates();
  buildMenu();
  createWindow();
  startPhones();
  unlockLogins(); // connects the cameras when it is done
  setTimeout(syncConnections, 300); // or without the logins, if that takes longer
  scanNow().catch(() => {});
  app.on('activate', () => { if (!win) createWindow(); });
});
// A Mac app stays open without a window, unless it was already told to quit.
app.on('window-all-closed', () => { if (process.platform !== 'darwin' || quitting) app.quit(); });
// Gives a last stop command time to arrive, but never hangs on a camera that is switched off.
const lastWords = () => Promise.race([Promise.all([stopHeld(true), store?.sealing]), new Promise((r) => setTimeout(r, 2000))]);
app.on('before-quit', (event) => {
  if (quitting) return;
  event.preventDefault();
  quitting = true;
  lastWords().finally(() => { remote.close(); pictures.drop(); app.quit(); });
});
