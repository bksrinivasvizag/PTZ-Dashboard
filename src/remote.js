'use strict';
// Phone control: a web page that the app itself serves on the local network. The page shows pictures and states and sends
// commands. It never gets a camera's address or login, and it can't change the list of cameras.
// Everything except the page's own files needs the key that is in the QR code. The key is long and random, so it can't be guessed.
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 8270; // or one of the next, when another program has it
const PORTS = 10;
const PING_MS = 10000; // the page notices by this that the connection is gone
const MOST_PHONES = 40;
const FONTS = { '/font/400.woff2': 'barlow/files/barlow-latin-400', '/font/500.woff2': 'barlow/files/barlow-latin-500', '/font/600.woff2': 'barlow/files/barlow-latin-600', '/font/title.woff2': 'barlow-semi-condensed/files/barlow-semi-condensed-latin-600' };
const FILES = {
  '/': ['src/phone/index.html', 'text/html; charset=utf-8'],
  '/phone/app.js': ['src/phone/app.js', 'text/javascript; charset=utf-8'],
  '/phone/style.css': ['src/phone/style.css', 'text/css; charset=utf-8'],
  '/phone/icon.png': ['src/phone/icon.png', 'image/png'],
  '/renderer/parts.js': ['src/renderer/parts.js', 'text/javascript; charset=utf-8'],
  '/renderer/colors.css': ['src/renderer/colors.css', 'text/css; charset=utf-8'],
  '/node_modules/htm/preact/standalone.module.js': ['node_modules/htm/preact/standalone.module.js', 'text/javascript; charset=utf-8'],
  ...Object.fromEntries(Object.entries(FONTS).map(([url, file]) => [url, [`node_modules/@fontsource/${file}-normal.woff2`, 'font/woff2']]))
};
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'no-store'
};

// Commands that replace each other. On a slow connection an older one can arrive after a newer one, and is then left out.
const LANES = { move: 'turn', stopMove: 'turn', home: 'turn', preset: 'turn', zoom: 'zoom', zoomTo: 'zoom', focus: 'focus', focusOnce: 'focus' };

const newKey = () => crypto.randomBytes(15).toString('base64url');
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest();
const fail = (error) => ({ ok: false, error });

class Remote {
  /** `start()` is what a page needs first. `calls` are the requests a page may make; each gets the phone first. `picture(cam, width, from)` gives { seq, jpeg } or null. */
  constructor({ start, calls, picture, changed = () => {}, host = '0.0.0.0' }) {
    Object.assign(this, { start, calls, picture, changed, host });
    this.server = null;
    this.phones = new Map(); // id of the page -> { id, res, active, last }
    this.files = new Map();
  }

  /** Starts on `port`, or on the first of the usual ones that is free. Returns the port. */
  async open(key, port = PORT) {
    await this.close();
    this.key = sha(key);
    for (const p of new Set([port, ...Array.from({ length: PORTS }, (_, i) => PORT + i)])) {
      const server = http.createServer((req, res) => this.answer(req, res).catch(() => res.destroy()));
      server.maxConnections = 300;
      try {
        await new Promise((resolve, reject) => { server.once('error', reject); server.listen(p, this.host, resolve); });
        server.on('error', () => {});
        this.server = server;
        this.ping = setInterval(() => this.send('ping', 0), PING_MS);
        return server.address().port;
      } catch (e) {
        if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') throw new Error(`Phone control could not start (${e.code}).`);
      }
    }
    throw new Error('Phone control could not start: other programs use all its ports. Restart this computer.');
  }

  async close() {
    clearInterval(this.ping);
    const server = this.server;
    this.server = null;
    for (const phone of this.phones.values()) phone.res.end();
    this.phones.clear();
    if (server) await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  }

  /** Something new for every phone. */
  send(channel, data) {
    if (!this.phones.size) return;
    const text = `event: ${channel}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const phone of this.phones.values()) {
      if (phone.res.writableLength > 1e6) phone.res.destroy(); // it does not read any more; when it is back, it connects again
      else phone.res.write(text);
    }
  }

  /** Whether someone controls this camera from a phone now. */
  watches(cam) { return [...this.phones.values()].some((p) => p.active === cam); }

  allowed(req, url) {
    const given = req.headers['x-key'] || url.searchParams.get('k');
    return !!given && crypto.timingSafeEqual(sha(given), this.key);
  }

  async answer(req, res) {
    for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
    const reply = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(data === undefined ? '' : JSON.stringify(data)); };
    let url;
    try { url = new URL(req.url, 'http://phone'); } catch { return reply(400); }
    const read = req.method === 'GET';
    if (read && Object.hasOwn(FILES, url.pathname)) return this.file(req, res, url.pathname);
    if (!this.allowed(req, url)) return reply(401, fail('This code does not work any more.'));
    if (read && url.pathname === '/check') return reply(204);
    if (read && url.pathname === '/events') return this.events(res, url);
    if (read && url.pathname.startsWith('/picture/')) return this.sendPicture(res, url, reply);
    if (req.method === 'POST' && url.pathname === '/call') return reply(200, await this.call(req));
    return reply(404);
  }

  file(req, res, name) {
    const [file, type] = FILES[name];
    if (!this.files.has(name)) {
      const body = fs.readFileSync(path.join(__dirname, '..', file));
      this.files.set(name, { body, tag: `"${crypto.createHash('sha256').update(body).digest('base64url').slice(0, 20)}"` });
    }
    const { body, tag } = this.files.get(name);
    res.setHeader('Cache-Control', 'no-cache'); // kept by the phone, but asked for again after an update of the app
    res.setHeader('ETag', tag);
    if (req.headers['if-none-match'] === tag) { res.writeHead(304); return res.end(); }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': body.length });
    res.end(body);
  }

  events(res, url) {
    const id = String(url.searchParams.get('id') || '').slice(0, 40);
    const old = this.phones.get(id);
    if (!id || (!old && this.phones.size >= MOST_PHONES)) { res.writeHead(503); return res.end(); }
    const phone = { id, res, active: old?.active || null, last: old?.last || new Map() };
    this.phones.set(id, phone);
    old?.res.end();
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(`event: start\ndata: ${JSON.stringify(this.start())}\n\n`);
    const gone = () => { if (this.phones.get(id) === phone) { this.phones.delete(id); this.changed(); } };
    res.on('close', gone);
    res.on('error', gone);
    this.changed();
  }

  async sendPicture(res, url, reply) {
    const number = (k) => Math.max(0, Math.floor(Number(url.searchParams.get(k))) || 0);
    let cam;
    try { cam = decodeURIComponent(url.pathname.slice('/picture/'.length)); } catch { return reply(400); }
    const began = Date.now();
    const p = await this.picture(cam, number('w'), number('from'));
    if (res.destroyed) return;
    if (!p) return reply(503);
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': p.jpeg.length, 'X-Picture': p.seq, 'X-Waited': Date.now() - began });
    res.end(p.jpeg);
  }

  async call(req) {
    let text = '';
    for await (const part of req.setEncoding('utf8')) { text += part; if (text.length > 20000) return fail('That is too long.'); }
    let ask;
    try { ask = JSON.parse(text); } catch { ask = null; }
    const { id, n, name, args } = ask || {};
    const phone = this.phones.get(id);
    if (!phone) return fail('No connection to PTZ Dashboard.');
    if (!Array.isArray(args) || !Object.hasOwn(this.calls, name)) return fail('Unknown request.');
    const lane = name === 'camera:active' ? name : [name, args[0], LANES[args[1]] || args[1], args[2]?.what].join(' ');
    if (!(n > (phone.last.get(lane) ?? -1))) return { ok: true, late: true };
    phone.last.set(lane, n);
    try { return { ok: true, value: await this.calls[name](phone, ...args) }; } catch (e) { return fail(e.message || 'Something went wrong.'); }
  }
}

// ---- The networks of this computer. The one that a phone most likely shares comes first. ----
const REMOTE = /zerotier|^feth|^zt|tailscale|wireguard|^utun|^wg|vpn/i;
const INSIDE = /virtual|vmware|vbox|vethernet|hyper-v|wsl|docker|loopback|bluetooth|dante|npcap|bridge|awdl|llw/i;
/** Each { id, name, address }. The id stays the same when the address changes. */
function networks(list = os.networkInterfaces()) {
  const rank = (name) => (INSIDE.test(name) ? 2 : REMOTE.test(name) ? 1 : 0);
  return Object.entries(list).flatMap(([id, all]) => (all || []).filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
    .map(({ address }, i) => ({ id: i ? `${id} ${i + 1}` : id, address, name: /^(feth|zt)|zerotier/i.test(id) ? 'ZeroTier' : /^(en|eth)\d/.test(id) ? 'Network' : id })))
    .sort((a, b) => rank(a.id) - rank(b.id));
}

module.exports = { Remote, networks, newKey, PORT };
