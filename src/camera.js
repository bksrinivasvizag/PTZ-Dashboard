'use strict';
// Talks to one Canon CR-N camera over its HTTP control interface.
const http = require('node:http');
const crypto = require('node:crypto');
const { readPictures } = require('./pictures');

const BASE = '/-wvhttp-01-/';
const TIMEOUT_MS = 4000;
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

class CameraError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code; // 'offline' | 'login' | 'refused' | 'invalid'
  }
}

/** "192.168.1.5" or "192.168.1.5:8080" -> { host, port }, or null when it is not an IPv4 address. */
function parseAddress(text) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::(\d{1,5}))?$/.exec(String(text || '').trim());
  if (!m || m.slice(1, 5).some((n) => Number(n) > 255)) return null;
  const port = m[5] ? Number(m[5]) : 80;
  if (port < 1 || port > 65535) return null;
  return { host: m.slice(1, 5).map(Number).join('.'), port };
}

/** The camera writes some characters as octal, for example "\40" for a space. */
/** Extra advice when a Mac may be blocking the app from the local network. That looks the same as "no route to the camera". */
function offlineHelp(code, platform = process.platform) {
  return platform === 'darwin' && (code === 'EHOSTUNREACH' || code === 'ENETUNREACH')
    ? 'If its power and cable are fine, open System Settings > Privacy & Security > Local Network and turn on PTZ Dashboard.' : null;
}

function decodeText(s) {
  return s.replace(/\\([0-3]?[0-7]{2})/g, (_, o) => String.fromCharCode(parseInt(o, 8))).trim();
}

function parseInfo(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i).replace(/:$/, '')] = line.slice(i + 1);
  }
  return out;
}

const num = (v) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const list = (v) => (v ? v.split(',').filter(Boolean) : []);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Allowed values for one setting: an explicit list, or a min/max range. */
function choices(info, key, step = 1) {
  const values = list(info[`${key}.list`]).map(Number);
  if (values.length) return { values };
  const min = num(info[`${key}.min`]);
  const max = num(info[`${key}.max`]);
  return min !== null && max !== null ? { min, max, step } : null;
}

/** A setting that is one number. A wide range gets steps of about a hundredth of it. */
function setting(info, key) {
  const value = num(info[key]);
  const range = choices(info, key);
  if (value === null || !range) return null;
  return { value, choices: range.values ? range : { ...range, step: Math.max(1, Math.round((range.max - range.min) / 100)) } };
}
/** How slow and how fast this camera can go, in its own units. */
const speedRange = (info, axis, most) => ({ min: num(info[`c.1.${axis}.speed.min`]) ?? 0, max: num(info[`c.1.${axis}.speed.max`]) || most });

// Zoom is reported as an angle of view: a large number is wide, a small number is close.
function zoomToPercent(z, min, max) {
  if (z === null || !min || !max || max <= min) return 0;
  return Math.round((Math.log(max / clamp(z, min, max)) / Math.log(max / min)) * 100);
}
function percentToZoom(p, min, max) {
  return Math.round(max / Math.pow(max / min, clamp(p, 0, 100) / 100));
}

/** What a preset can hold, in the camera's own words: position, focus, exposure, white balance, custom picture and stabilizer. */
const PRESET_PARTS = ['ptz', 'focus', 'exp', 'wb', 'cp', 'is'];

/**
 * A preset's own recall speed, when it is slower than the maximum. Saving a position resets it to the maximum, unless it is sent along.
 * The separate pan, tilt and zoom speeds are left out: a CR-N100 reports them on another scale than the one it documents for sending.
 */
function slowSpeed(info, n) {
  const v = num(info[`p.${n}.ptz.speed`]);
  return v && v < num(info['p.ptzspeed.max']) ? `&ptz.speed=${v}` : '';
}

const modelOf = (info) => (info['s.hardware'] || info['c.1.type'] || '').replace(/^Canon\s+/, '');

function readState(info) {
  const c = (k) => info[`c.1.${k}`];
  const shooting = c('shooting') || null;
  const exp = c('exp') || null;
  const manualExposure = shooting === 'manual' && exp === 'manual';
  const zoomMin = num(c('zoom.min'));
  const zoomMax = num(c('zoom.max'));
  const part = (name, key) => {
    if (!c(`${key}.mode`)) return null;
    return { name, mode: manualExposure ? c(`${key}.mode`) : 'auto', modes: list(c(`${key}.mode.list`)), value: num(c(key)), choices: choices(info, `c.1.${key}`) };
  };

  const shutter = part('shutter', 'me.shutter');
  if (shutter) {
    const key = { clearscan: 'me.clearscan', angle: 'me.angle' }[shutter.mode];
    if (key) {
      shutter.value = num(c(key));
      shutter.choices = choices(info, `c.1.${key}`, 10);
    }
  }

  const presets = [];
  let freeSlot = null;
  const count = num(info['p.count']) || 0;
  for (let n = 1; n <= count; n++) {
    if (info[`p.${n}.content`] === 'enabled') {
      presets.push({
        n, name: decodeText((info[`p.${n}.name.utf8`] || '').replace(/^\$NA$/, '')) || `Preset ${n}`, // $NA: saved without a name
        holds: PRESET_PARTS.filter((k) => info[`p.${n}.content.${k}`] === 'enabled'), speed: slowSpeed(info, n)
      });
    }
    else if (freeSlot === null) freeSlot = n;
  }

  const jpg = list(info['v.list']).find((v) => v.startsWith('jpg:'));
  return {
    model: modelOf(info),
    firmware: info['s.firmware'] || '',
    video: jpg ? jpg.split(':').slice(0, 2).join(':') : 'jpg:1280x720',
    standby: (info['s.system.status'] || 'idle') === 'standby',
    manualExposure,
    pan: num(c('pan')), tilt: num(c('tilt')),
    zoom: { min: zoomMin, max: zoomMax, percent: zoomToPercent(num(c('zoom')), zoomMin, zoomMax) },
    focus: c('focus') ? {
      mode: c('focus'), modes: list(c('focus.list')),
      // The camera counts up towards near. Here 0 is near and 100 is far, like the Near and Far buttons.
      percent: Math.round(clamp(((num(c('focus.value.max')) - num(c('focus.value'))) / ((num(c('focus.value.max')) - num(c('focus.value.min'))) || 1)) * 100, 0, 100)) || 0
    } : null,
    iris: part('iris', 'me.diaphragm'),
    shutter,
    gain: part('gain', 'me.gain'),
    wb: c('wb') ? { mode: c('wb'), modes: list(c('wb.list')), kelvin: num(c('wb.kelvin')), choices: choices(info, 'c.1.wb.kelvin') } : null,
    tint: setting(info, 'c.1.wb.kelvin.cc'),
    black: setting(info, 'c.1.blacklevel'),
    speeds: { pan: speedRange(info, 'pan', 10000), tilt: speedRange(info, 'tilt', 10000), zoom: speedRange(info, 'zoom', 127) },
    presets, freeSlot
  };
}

// ---- Commands. Only these can be sent; the screen never supplies a raw address. ----
const speedOr = (v, usual) => (Number.isFinite(v) && v > 0 ? v : usual);
/** Degrees per second to the camera's hundredths, within what this camera can do. */
const turnSpeed = (v, { min, max } = { min: 0, max: 10000 }) => Math.round(clamp(speedOr(v, 6) * 100, min, max));
/** A percentage of the fastest zoom of this camera to the camera's own scale. */
const zoomSpeed = (v, { min, max } = { min: 0, max: 127 }) => clamp(Math.floor(speedOr(v, 38) * max / 100), Math.max(1, min), max);
const whole = (v, what) => {
  if (!Number.isInteger(v)) throw new CameraError(`${what} is not valid.`, 'invalid');
  return v;
};
const oneOf = (v, allowed, what) => {
  if (!allowed.includes(v)) throw new CameraError(`${what} is not available on this camera.`, 'invalid');
  return v;
};
const allowedValue = (v, ch, what) => {
  whole(v, what);
  if (!ch) throw new CameraError(`${what} can't be set in this mode.`, 'invalid');
  if (ch.values ? !ch.values.includes(v) : v < ch.min || v > ch.max) throw new CameraError(`${what} is outside this camera's range.`, 'invalid');
  return v;
};
const STOP = /^control\.cgi\?(pan=stop&tilt=stop|zoom=stop|focus\.action=stop)$/;
const STOP_TRIES = 6; // a stop that gets lost would leave the camera moving
const MANUAL = 'c.1.shooting=manual&c.1.exp=manual&';
const EXPOSURE = { iris: 'me.diaphragm', shutter: 'me.shutter', gain: 'me.gain' };

/** Returns { key, path }. Newer commands replace waiting ones that have the same key. */
function buildCommand(name, a = {}, state = null) {
  const control = (key, q) => ({ key, path: `control.cgi?${q}` });
  switch (name) {
    case 'move': {
      const x = Math.sign(Number(a.x) || 0);
      const y = Math.sign(Number(a.y) || 0);
      const pan = x ? `pan=${x < 0 ? 'left' : 'right'}&pan.speed.dir=${turnSpeed(a.speed, state?.speeds.pan)}` : 'pan=stop';
      const tilt = y ? `tilt=${y > 0 ? 'up' : 'down'}&tilt.speed.dir=${turnSpeed(a.speed, state?.speeds.tilt)}` : 'tilt=stop';
      return control('pt', `${pan}&${tilt}`);
    }
    case 'stopMove': return control('pt', 'pan=stop&tilt=stop');
    case 'home': return control('pt', 'pan=0&tilt=0');
    case 'zoom': {
      const d = Math.sign(Number(a.dir) || 0);
      return control('zoom', d ? `zoom=${d > 0 ? 'tele' : 'wide'}&zoom.speed.dir=${zoomSpeed(a.speed, state?.speeds.zoom)}` : 'zoom=stop');
    }
    case 'zoomTo':
      if (!state?.zoom?.max) throw new CameraError('Zoom position is not known yet.', 'invalid');
      return control('zoom', `zoom=${percentToZoom(whole(a.percent, 'Zoom'), state.zoom.min, state.zoom.max)}`);
    case 'focusMode': return control('focusMode', `focus=${oneOf(a.mode, ['auto', 'manual'], 'Focus mode')}`);
    case 'focus': {
      const d = Math.sign(Number(a.dir) || 0);
      return control('focus', `focus.action=${d ? (d < 0 ? 'near' : 'far') : 'stop'}`);
    }
    case 'focusOnce': return control('focus', 'focus.action=one_shot');
    case 'exposureMode': {
      const key = EXPOSURE[oneOf(a.what, Object.keys(EXPOSURE), 'That setting')];
      oneOf(a.mode, state?.[a.what]?.modes || [], 'That mode');
      return control(`${a.what}Mode`, `${state.manualExposure ? '' : MANUAL}c.1.${key}.mode=${a.mode}`);
    }
    case 'exposureValue': {
      const s = state?.[oneOf(a.what, Object.keys(EXPOSURE), 'That setting')];
      if (!s || s.mode === 'auto') throw new CameraError('Switch it to manual first.', 'invalid');
      const v = allowedValue(a.value, s.choices, a.what[0].toUpperCase() + a.what.slice(1));
      const key = a.what === 'shutter' && ['clearscan', 'angle'].includes(s.mode) ? `me.${s.mode}` : EXPOSURE[a.what];
      return control(a.what, `c.1.${key}=${v}`);
    }
    case 'wbMode': return control('wbMode', `c.1.wb=${oneOf(a.mode, state?.wb?.modes || [], 'That white balance')}`);
    case 'kelvin': return control('kelvin', `c.1.wb.kelvin=${allowedValue(a.value, state?.wb?.choices, 'Kelvin')}`);
    case 'tint': return control('tint', `c.1.wb.kelvin.cc=${allowedValue(a.value, state?.tint?.choices, 'Tint')}`);
    case 'black': return control('black', `c.1.blacklevel=${allowedValue(a.value, state?.black?.choices, 'Black level')}`);
    case 'preset': {
      const n = whole(a.n, 'Preset');
      if (!state?.presets?.some((p) => p.n === n)) throw new CameraError('That preset is empty.', 'invalid');
      return control('pt', `p=${n}`);
    }
    case 'savePreset': {
      // Without a number it goes to an empty slot. An existing preset is replaced only when it is named.
      const isNew = a.n === undefined || a.n === null;
      const old = isNew ? null : state?.presets?.find((p) => p.n === whole(a.n, 'Preset'));
      if (isNew && !state?.freeSlot) throw new CameraError('All preset slots on this camera are used.', 'invalid');
      if (!isNew && !old) throw new CameraError('That preset is empty.', 'invalid');
      const label = String(a.label || '').trim().slice(0, 32);
      if (!label) throw new CameraError('Enter a preset name.', 'invalid');
      const has = (k) => Array.isArray(a.parts) && a.parts.includes(k);
      if (!PRESET_PARTS.some(has)) throw new CameraError('Choose at least one thing to save.', 'invalid');
      // Every part is always sent. The camera would take the position out of the preset when it is left out.
      const parts = PRESET_PARTS.every(has) ? 'all=enabled' : PRESET_PARTS.map((k) => `${k}=${has(k) ? 'enabled' : 'disabled'}`).join('&');
      return { key: 'savePreset', path: `preset/set?p=${old ? old.n : state.freeSlot}&name=${encodeURIComponent(label)}&${parts}${has('ptz') && old ? old.speed : ''}` };
    }
    default: throw new CameraError('Unknown command.', 'invalid');
  }
}

class CameraClient {
  constructor({ address, username = '', password = '' }) {
    const a = parseAddress(address);
    if (!a) throw new CameraError('That IP address is not valid.', 'invalid');
    this.host = a.host;
    this.port = a.port;
    this.username = username;
    this.password = password;
    this.challenge = null;
    this.nc = 0;
    this.agent = new http.Agent({ keepAlive: true, maxSockets: 3 });
    this.waiting = new Map();
    this.sending = false;
    this.info = {};
    this.state = null;
  }

  authHeader(path) {
    if (!this.challenge || !this.username) return null;
    const { scheme, params: p } = this.challenge;
    if (scheme === 'basic') return `Basic ${Buffer.from(`${this.username}:${this.password}`).toString('base64')}`;
    const nc = String(++this.nc).padStart(8, '0');
    const cnonce = crypto.randomBytes(8).toString('hex');
    const ha1 = md5(`${this.username}:${p.realm}:${this.password}`);
    const ha2 = md5(`GET:${path}`);
    const qop = (p.qop || '').split(',').map((q) => q.trim()).includes('auth');
    const response = qop ? md5(`${ha1}:${p.nonce}:${nc}:${cnonce}:auth:${ha2}`) : md5(`${ha1}:${p.nonce}:${ha2}`);
    return `Digest username="${this.username}", realm="${p.realm}", nonce="${p.nonce}", uri="${path}", response="${response}"`
      + (p.opaque ? `, opaque="${p.opaque}"` : '') + (qop ? `, qop=auth, nc=${nc}, cnonce="${cnonce}"` : '');
  }

  once(path, again = true) {
    return new Promise((resolve, reject) => {
      const auth = this.authHeader(path);
      const offline = (err) => reject(Object.assign(new CameraError('Camera not answering.', 'offline'), { help: offlineHelp(err?.code) }));
      const req = http.get({ host: this.host, port: this.port, path, agent: this.agent, headers: auth ? { Authorization: auth } : {} }, (res) => {
        const parts = [];
        res.on('data', (d) => parts.push(d));
        res.on('end', () => { clearTimeout(timer); resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts).toString('utf8') }); });
        res.on('error', (err) => { clearTimeout(timer); offline(err); });
      });
      const timer = setTimeout(() => req.destroy(new Error('timeout')), TIMEOUT_MS);
      req.on('error', (err) => {
        clearTimeout(timer);
        // The camera had just closed a connection that was kept open. Nothing is wrong, so use a new one.
        if (again && req.reusedSocket && err.code === 'ECONNRESET') this.once(path, false).then(resolve, reject);
        else offline(err);
      });
    });
  }

  async get(path) {
    const full = BASE + path;
    let res = await this.once(full);
    if (res.status === 401 && this.username) {
      const header = res.headers['www-authenticate'] || '';
      const params = {};
      for (const m of header.matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]+))/g)) params[m[1].toLowerCase()] = m[2] ?? m[3];
      this.challenge = { scheme: header.split(' ')[0].toLowerCase(), params };
      this.nc = 0;
      res = await this.once(full);
    }
    if (res.status === 401) {
      this.challenge = null;
      throw new CameraError(this.username ? 'The saved camera login was not accepted.' : 'This camera asks for a login.', 'login');
    }
    const live = res.headers['livescope-status'] || '0';
    if (res.status >= 400 || !/^0\b/.test(live)) {
      throw new CameraError(`The camera refused this (${/^0\b/.test(live) ? res.status : live}).`, 'refused');
    }
    return res.body;
  }

  async refresh(all = true) {
    const body = await this.get(`info.cgi?item=${all ? 'c.1,p,v,s' : 'c.1'}`);
    const fresh = parseInfo(body);
    if (all) this.info = fresh;
    else this.info = { ...Object.fromEntries(Object.entries(this.info).filter(([k]) => !k.startsWith('c.1.'))), ...fresh };
    this.state = readState(this.info);
    return this.state;
  }

  /** Only the model and the camera's own name. A very small answer, for searching the network. */
  async describe() {
    const info = parseInfo(await this.get('info.cgi?item=s.hardware,c.1.type,c.1.name.utf8'));
    return { model: modelOf(info), name: decodeText(info['c.1.name.utf8'] || '') };
  }

  /** Opens the live picture and gives each JPEG to `take`, until the function that this returns is called. `ended` tells that the camera stopped. */
  live(take, ended) {
    let req, done = false;
    const end = () => { if (!done) { done = true; req?.destroy(); ended(); } };
    const open = (again) => {
      const path = `${BASE}video.cgi?v=${this.state?.video || 'jpg:1280x720'}`;
      const auth = this.authHeader(path);
      req = http.get({ host: this.host, port: this.port, path, agent: false, headers: auth ? { Authorization: auth } : {} }, (res) => {
        if (res.statusCode === 401 && again && this.username) {
          res.resume();
          // Any other question renews the login.
          this.get('info.cgi?item=c.1.type').then(() => { if (!done) open(false); }, end);
          return;
        }
        if (res.statusCode !== 200) return end();
        readPictures(res, /boundary="?([^";]+)/i.exec(res.headers['content-type'] || '')?.[1] || 'boundary', (jpeg) => { if (!done) take(jpeg); });
        res.on('close', end);
        res.on('error', end);
      });
      req.setTimeout(TIMEOUT_MS, end);
      req.on('error', () => { if (!again || !req.res) end(); });
    };
    open(true);
    return () => { done = true; req.destroy(); };
  }

  /** Sends one command at a time. A newer one with the same key replaces one still waiting. A stop is sent again until the camera takes it. */
  send(name, args) {
    let cmd;
    try { cmd = buildCommand(name, args, this.state); } catch (e) { return Promise.reject(e); }
    return new Promise((resolve, reject) => {
      const old = this.waiting.get(cmd.key);
      if (old) old.resolve();
      this.waiting.delete(cmd.key);
      this.waiting.set(cmd.key, { path: cmd.path, tries: STOP.test(cmd.path) ? STOP_TRIES : 1, resolve, reject });
      this.pump();
    });
  }

  async pump() {
    if (this.sending) return;
    this.sending = true;
    while (this.waiting.size) {
      const [key, job] = this.waiting.entries().next().value;
      this.waiting.delete(key);
      try { await this.get(job.path); job.resolve(); } catch (e) {
        job.tries--;
        if (!job.tries || e.code === 'login') { job.reject(e); continue; }
        await new Promise((r) => setTimeout(r, 60));
        if (this.waiting.has(key)) job.resolve(); // replaced by a newer command
        else this.waiting.set(key, job);
      }
    }
    this.sending = false;
  }

  /** Stops every movement at once. */
  async stopAll() {
    const stop = (name, args) => this.send(name, args).catch(() => {});
    await Promise.all([stop('stopMove'), stop('zoom', { dir: 0 }), this.state?.focus?.mode === 'manual' ? stop('focus', { dir: 0 }) : null]);
  }

  close() { this.agent.destroy(); }
}

module.exports = { CameraClient, CameraError, offlineHelp, parseAddress, parseInfo, readState, buildCommand, decodeText, zoomToPercent, percentToZoom };
