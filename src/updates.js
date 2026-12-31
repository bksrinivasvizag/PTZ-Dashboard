'use strict';
// New versions of the app, from the project's releases on GitHub.
// With automatic updates on, a new version is downloaded in the background and installed when the app is closed, or at
// once with "Restart now". The app never closes by itself: it may be in use in a hall.
//
// On Windows this is electron-updater. On a Mac that only works for apps signed with a paid Apple account, so there
// MacUpdater below replaces the app itself. Both read the list of files that the build adds to every release
// (latest.yml, latest-mac.yml) and check the download against the checksum in it.
const { execFile, spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');

const RELEASES = 'https://github.com/bksrinivasvizag/PTZ-Dashboard/releases';
const FIRST_CHECK = 10 * 1000; // after the start: the cameras are connected first
const CHECK_EVERY = 4 * 60 * 60 * 1000;

/** state.status: idle, checking, latest, available (found, not downloaded), downloading, ready, error */
function createUpdates({ updater, version, auto, saveAuto, onChange }) {
  const state = { version, auto, status: 'idle', next: null, asked: false, manual: updater.canInstall === false };
  let timers = [];
  const set = (patch) => {
    Object.assign(state, patch);
    onChange({ ...state });
    if (['latest', 'ready', 'error'].includes(state.status)) state.asked = false; // answered
  };

  updater.autoDownload = false; // decided when a version is found, so the setting counts at that moment
  updater.autoInstallOnAppQuit = auto;
  updater.on('update-available', ({ version: next }) => { set({ status: 'available', next }); if (state.auto || state.asked) download(); });
  updater.on('update-not-available', () => set({ status: 'latest', next: null }));
  updater.on('update-downloaded', ({ version: next }) => set({ status: 'ready', next }));
  updater.on('error', () => {
    if (state.status === 'ready') return; // what was downloaded is still there
    set({ status: state.asked ? 'error' : 'idle' }); // no internet at an automatic check: the next one tries again
  });

  function check(asked = false) {
    if (['checking', 'downloading'].includes(state.status)) return void (asked && set({ asked }));
    if (state.status === 'ready') return void set({ asked });
    set({ status: 'checking', asked });
    Promise.resolve(updater.checkForUpdates()).catch(() => {}); // reported by the error event
  }
  function download() {
    if (state.manual) return; // this copy can't replace itself: the screen offers the download page
    updater.autoInstallOnAppQuit = true; // also when only this one version was asked for
    set({ status: 'downloading' });
    Promise.resolve(updater.downloadUpdate()).catch(() => {});
  }
  function start() {
    timers.forEach(clearTimeout);
    timers = state.auto ? [setTimeout(check, FIRST_CHECK), setInterval(check, CHECK_EVERY)] : [];
    timers.forEach((t) => t.unref());
  }
  function setAuto(on) {
    saveAuto(on);
    updater.autoInstallOnAppQuit = on;
    set({ auto: on, asked: false });
    start();
    if (on) check();
  }
  return { state: () => ({ ...state }), start, check, setAuto, restart: () => { if (state.status === 'ready') updater.quitAndInstall(true, true); } };
}

// ---- Mac ----
/** "1.10.0" is newer than "1.9.2" */
function newer(a, b) {
  const [x, y] = [a, b].map((v) => String(v).split('.').map((n) => parseInt(n, 10) || 0));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

/** latest-mac.yml, as the build writes it -> the version, and the .zip for this kind of Mac */
function readFeed(text, arch) {
  const version = /^version:\s*'?(\d+\.\d+\.\d+)'?\s*$/m.exec(text)?.[1];
  const files = [...text.matchAll(/^\s*- url: *'?([\w.-]+\.zip)'?\s+sha512: *'?([\w+/=]+)'?\s+size: *(\d+)/gm)].map(([, name, sha512, size]) => ({ name, sha512, size: Number(size) }));
  const file = files.find((f) => f.name.endsWith(`-${arch}.zip`));
  if (!version || !file) throw new Error('The list of the new version is not complete.');
  return { version, file };
}

const runProgram = (program, args) => new Promise((resolve, reject) => {
  execFile(program, args, { timeout: 5 * 60 * 1000 }, (e, out) => (e ? reject(e) : resolve(String(out).trim())));
});

// Runs after the app has ended, because an app can't replace itself while it is open. If the new version can't be put in
// place, the old one goes back and a note is left for the next start.
const SWAP = `
pid="$1"; app="$2"; new="$3"; again="$4"; work="$5"; old="$work/old.app"
n=0; while kill -0 "$pid" 2>/dev/null; do n=$((n+1)); [ $n -gt 600 ] && exit 1; sleep 0.2; done
rm -rf "\${old:?}"
if mv "$app" "$old"; then
  if mv "$new" "$app"; then rm -rf "\${old:?}"; else mv "$old" "$app"; echo 1 > "$work/failed"; fi
else echo 1 > "$work/failed"; fi
if [ "$again" = 1 ]; then open "$app"; fi
`;

/** Takes the place of electron-updater on a Mac, with the same events and methods. */
class MacUpdater extends EventEmitter {
  constructor({ version, bundle, work, fetch, quit, arch = process.arch, run = runProgram, releases = RELEASES }) {
    super();
    Object.assign(this, { version, bundle, work, fetch, quit, arch, run, releases, autoInstallOnAppQuit: true, found: null, ready: false, again: false });
    this.next = path.join(work, 'next.app');
    const failed = path.join(work, 'failed'); // the last try went wrong: now only offer the download page, and try again after the next start
    this.canInstall = this.replaceable() && !fs.existsSync(failed);
    fs.rmSync(failed, { force: true });
  }

  /** Not when started from the .dmg or from Downloads, and not when another user of this Mac installed it. */
  replaceable() {
    if (!this.bundle.endsWith('.app') || this.bundle.includes('/AppTranslocation/') || this.bundle.startsWith('/Volumes/')) return false;
    try { for (const p of [this.bundle, path.dirname(this.bundle)]) fs.accessSync(p, fs.constants.W_OK); return true; } catch { return false; }
  }

  async get(url, ms) {
    const res = await this.fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(ms) });
    if (!res.ok) throw new Error(`The download page answered ${res.status}.`);
    return res;
  }

  async checkForUpdates() {
    try {
      const found = readFeed(await (await this.get(`${this.releases}/latest/download/latest-mac.yml`, 30 * 1000)).text(), this.arch);
      this.found = found;
      this.emit(newer(found.version, this.version) ? 'update-available' : 'update-not-available', found);
    } catch (e) { this.emit('error', e); }
  }

  async downloadUpdate() {
    const { version, file } = this.found;
    const zip = path.join(this.work, 'next.zip');
    const open = path.join(this.work, 'open');
    const clear = () => { for (const p of [zip, open]) fs.rmSync(p, { recursive: true, force: true }); };
    try {
      if (!(await this.whole(version))) { // it may be there from before, when the Mac was switched off without closing the app
        clear();
        fs.rmSync(this.next, { recursive: true, force: true });
        fs.mkdirSync(open, { recursive: true });
        await this.save(`${this.releases}/download/v${version}/${file.name}`, zip, file);
        await this.run('/usr/bin/ditto', ['-x', '-k', zip, open]);
        const name = fs.readdirSync(open).find((n) => n.endsWith('.app'));
        if (!name) throw new Error('There is no app in the download.');
        fs.renameSync(path.join(open, name), this.next);
        if (!(await this.whole(version))) throw new Error('The downloaded app is not complete.');
      }
      this.ready = true;
      this.emit('update-downloaded', { version });
    } catch (e) { this.emit('error', e); } finally { clear(); }
  }

  async save(url, to, { size, sha512 }) {
    const hash = createHash('sha512');
    const out = fs.openSync(to, 'w');
    let got = 0;
    try {
      const res = await this.get(url, 60 * 60 * 1000);
      for await (const part of res.body) {
        got += part.length;
        if (got > size) break;
        hash.update(part);
        fs.writeSync(out, part);
      }
    } finally { fs.closeSync(out); }
    if (got !== size || hash.digest('base64') !== sha512) throw new Error('The download is damaged.');
  }

  /** Is the waiting app this version of this app, complete and with a valid signature? */
  async whole(version) {
    if (!fs.existsSync(this.next)) return false;
    const value = (app, key) => this.run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', path.join(app, 'Contents', 'Info.plist')]);
    try {
      if ((await value(this.next, 'CFBundleShortVersionString')) !== version) return false;
      if ((await value(this.next, 'CFBundleIdentifier')) !== (await value(this.bundle, 'CFBundleIdentifier'))) return false;
      await this.run('/usr/bin/codesign', ['--verify', '--deep', '--strict', this.next]);
      return true;
    } catch { return false; }
  }

  quitAndInstall() { this.again = true; this.quit(); }

  /** Called when the app has closed everything and is about to end. */
  atQuit() {
    if (!this.ready || !(this.autoInstallOnAppQuit || this.again)) return;
    spawn('/bin/sh', ['-c', SWAP, 'ptz-dashboard-update', String(process.pid), this.bundle, this.next, this.again ? '1' : '0', this.work], { detached: true, stdio: 'ignore' }).unref();
  }
}

/** The updater for this computer. Kept in module.exports.updater, where the app check can reach it. */
function makeUpdater({ app, net }) {
  let updater;
  if (app.isPackaged && process.platform === 'win32') {
    updater = require('electron-updater').autoUpdater;
    updater.logger = null;
  } else if (app.isPackaged && process.platform === 'darwin') {
    updater = new MacUpdater({ version: app.getVersion(), bundle: path.resolve(process.execPath, '..', '..', '..'), work: path.join(app.getPath('userData'), 'update'), fetch: net.fetch, quit: () => app.quit() });
    app.on('quit', () => updater.atQuit());
  } else { // started from the source: nothing to replace
    updater = new EventEmitter();
    updater.checkForUpdates = () => updater.emit('error', new Error('Not an installed app.'));
  }
  module.exports.updater = updater;
  return updater;
}

module.exports = { createUpdates, makeUpdater, MacUpdater, readFeed, newer, RELEASES };
