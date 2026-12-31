'use strict';
// A simulated Canon CR-N camera, for testing without touching a real one.
// Run "npm run fake-cameras" to start four of them, then add 127.0.0.1:8101 to 8104 in the app.
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const FRAMES = fs.readdirSync(path.join(__dirname, 'frames')).sort().map((f) => fs.readFileSync(path.join(__dirname, 'frames', f)));
const IRIS = '260,280,310,340,370,400,440,480,520,560,620,670,730,800,870,950,1000,1100,1200,1400,1500,1600,1700,1900,2100,2200';
const SHUTTER = '25,29,30,33,40,50,60,75,90,100,120,150,180,210,250,300,350,400,500,600,700,800,1000,1200,1400,1600,2000';

// What each part of a preset stands for.
const PARTS = {
  ptz: ['pan', 'tilt', 'zoom'], focus: ['focus', 'focus.value'], wb: ['wb', 'wb.kelvin', 'wb.kelvin.cc'], is: ['is'], cp: ['cp', 'blacklevel'],
  exp: ['shooting', 'exp', 'me.diaphragm.mode', 'me.diaphragm', 'me.shutter.mode', 'me.shutter', 'me.gain.mode', 'me.gain']
};
const SPEEDS = { pan: 30000, tilt: 18000, zoom: 15, ptz: 100 }; // what a CR-N100 gives a preset that is saved without speeds

function startInfo(model, name) {
  const info = {
    's.system.status': 'idle', 's.hardware': `Canon ${model}`, 's.firmware': '1.7.0', 'v.list': 'h264:1920x1080:0:25000,jpg:1280x720:6:12500',
    'c.1.type': `Canon ${model}`, 'c.1.name.utf8': name, 'c.1.shooting': 'manual', 'c.1.shooting.list': 'fullauto,manual,scene', 'c.1.exp': 'manual', 'c.1.exp.list': 'auto,av,tv,manual',
    'c.1.me.diaphragm.mode': 'auto', 'c.1.me.diaphragm.mode.list': 'auto,manual', 'c.1.me.diaphragm': '260', 'c.1.me.diaphragm.list': IRIS,
    'c.1.me.shutter.mode': 'speed', 'c.1.me.shutter.mode.list': 'auto,speed,slow,clearscan,angle', 'c.1.me.shutter': '50', 'c.1.me.shutter.list': SHUTTER,
    'c.1.me.clearscan': '2997', 'c.1.me.clearscan.min': '2500', 'c.1.me.clearscan.max': '25040',
    'c.1.me.angle': '18000', 'c.1.me.angle.list': '36000,27000,18000,9000,4500,2250,1125',
    'c.1.me.gain.mode': 'auto', 'c.1.me.gain.mode.list': 'auto,manual', 'c.1.me.gain': '290', 'c.1.me.gain.list': Array.from({ length: 73 }, (_, i) => i * 5).join(','),
    'c.1.wb': 'kelvin', 'c.1.wb.list': 'auto,manual,wb_a,wb_b,daylight,tungsten,kelvin', 'c.1.wb.kelvin': '4550', 'c.1.wb.kelvin.list': '2000,2500,3200,3800,4300,4550,5000,5600,6500,8000,10000,15000',
    'c.1.focus': 'auto', 'c.1.focus.list': 'auto,manual', 'c.1.focus.value': '1223', 'c.1.focus.value.min': '1111', 'c.1.focus.value.max': '2018',
    'c.1.zoom': '6560', 'c.1.zoom.min': '360', 'c.1.zoom.max': '6560', 'c.1.pan': '60', 'c.1.pan.min': '-17000', 'c.1.pan.max': '17000', 'c.1.tilt': '-112', 'c.1.tilt.min': '-3000', 'c.1.tilt.max': '10000',
    'c.1.is': 'off', 'c.1.is.list': 'off,on1,on2', 'c.1.cp': '1', 'c.1.cp.list': '1,2,3',
    'c.1.wb.kelvin.cc': '0', 'c.1.wb.kelvin.cc.min': '-20', 'c.1.wb.kelvin.cc.max': '20', 'c.1.blacklevel': '0', 'c.1.blacklevel.min': '-250', 'c.1.blacklevel.max': '250',
    'c.1.pan.speed.min': '20', 'c.1.tilt.speed.min': '20', 'c.1.zoom.speed.min': '0', 'c.1.pan.speed.max': '10000', 'c.1.tilt.speed.max': '10000', 'c.1.zoom.speed.max': '127', 'p.ptzspeed.min': '1', 'p.ptzspeed.max': '100', 'p.count': '100'
  };
  ['Murli', 'Full Stage', 'Center', 'Left', 'Right', 'Sisters', 'Brothers', '', '1\\40'].forEach((name, i) => {
    info[`p.${i + 1}.name.utf8`] = name;
    info[`p.${i + 1}.content`] = 'enabled';
  });
  for (let n = 10; n <= 100; n++) { info[`p.${n}.name.utf8`] = ''; info[`p.${n}.content`] = 'disabled'; }
  for (let n = 1; n <= 100; n++) for (const k of Object.keys(PARTS)) info[`p.${n}.content.${k}`] = k === 'ptz' && n < 10 ? 'enabled' : 'disabled';
  return info;
}

function fakeCamera({ port = 0, host = '127.0.0.1', model = 'CR-N300', login = null, delay = 0, name = 'Camera' } = {}) {
  const info = startInfo(model, name);
  const log = [];
  const streams = new Set();
  const motion = { pan: 0, tilt: 0, zoom: 0, focus: 0 };
  const saved = {}; // preset number -> { part: { setting: value } }
  const ramps = {};
  const nonce = crypto.randomBytes(8).toString('hex');
  const bound = (k, v) => { info[k] = String(Math.round(Math.min(Number(info[`${k}.max`]), Math.max(Number(info[`${k}.min`]), v)))); };
  const tick = setInterval(() => {
    if (motion.pan) bound('c.1.pan', Number(info['c.1.pan']) + motion.pan / 10);
    if (motion.tilt) bound('c.1.tilt', Number(info['c.1.tilt']) + motion.tilt / 10);
    if (motion.zoom) bound('c.1.zoom', Number(info['c.1.zoom']) * (1 - motion.zoom / 1000));
    if (motion.focus) bound('c.1.focus.value', Number(info['c.1.focus.value']) + motion.focus * 12);
  }, 100);

  const control = (q) => {
    for (const [raw, v] of q) {
      const k = raw.replace(/^c\.1\./, '');
      if (k === 'pan' || k === 'tilt') {
        if (/^-?\d+$/.test(v)) { motion[k] = 0; bound(`c.1.${k}`, Number(v)); }
        else motion[k] = { left: -1, right: 1, up: 1, down: -1, stop: 0 }[v] * Number(q.get(`${k}.speed.dir`) || 0);
      } else if (k === 'zoom') {
        if (/^\d+$/.test(v)) { motion.zoom = 0; bound('c.1.zoom', Number(v)); } else motion.zoom = { tele: 1, wide: -1, stop: 0 }[v] * Number(q.get('zoom.speed.dir') || 0);
      } else if (k === 'focus.action') motion.focus = { near: 1, far: -1 }[v] || 0; // the real camera counts up towards near
      else if (k === 'p') {
        if (info[`p.${v}.content`] !== 'enabled') return '404 Preset Not Found';
        // Only what the preset holds changes. The presets it starts with have a made-up position.
        if (info[`p.${v}.content.ptz`] === 'enabled') {
          motion.pan = motion.tilt = motion.zoom = 0;
          if (!saved[v]?.ptz) { bound('c.1.pan', Number(v) * 500 - 2000); bound('c.1.tilt', -300); bound('c.1.zoom', 3000); }
        }
        for (const part of Object.keys(PARTS)) if (info[`p.${v}.content.${part}`] === 'enabled') Object.assign(info, saved[v]?.[part]);
      } else if (/\.speed\.dir$/.test(k)) continue;
      else if (`c.1.${k}` in info) {
        const allowed = info[`c.1.${k}.list`];
        if (allowed && !allowed.split(',').includes(v)) return '406 Parameter Out Of Range';
        if (Number(v) < Number(info[`c.1.${k}.min`]) || Number(v) > Number(info[`c.1.${k}.max`])) return '406 Parameter Out Of Range';
        if (k === 'wb.kelvin.cc' && info['c.1.wb'] === 'manual') return '408 Parameter Conflict';
        // Like the real camera, exposure values arrive smoothly instead of at once.
        clearTimeout(ramps[k]);
        if (/^me\.(diaphragm|gain|shutter|angle|clearscan)$/.test(k)) ramps[k] = setTimeout(() => { info[`c.1.${k}`] = v; }, 1200).unref();
        else info[`c.1.${k}`] = v;
        // As in Canon's specification: with a fixed white balance, tint has a smaller range.
        if (k === 'wb') { const most = ['daylight', 'tungsten'].includes(v) ? 5 : 20; Object.assign(info, { 'c.1.wb.kelvin.cc.min': String(-most), 'c.1.wb.kelvin.cc.max': String(most) }); bound('c.1.wb.kelvin.cc', Number(info['c.1.wb.kelvin.cc'])); }
      } else return '406 Unknown Parameter';
    }
    return q.size ? '0' : '406 Parameter Missing';
  };

  const authorised = (req) => {
    if (!login) return true;
    const h = req.headers.authorization || '';
    const p = Object.fromEntries([...h.matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]+))/g)].map((m) => [m[1], m[2] ?? m[3]]));
    if (p.username !== login.username || p.nonce !== nonce) return false;
    const ha1 = md5(`${login.username}:Camera:${login.password}`);
    return p.response === md5(`${ha1}:${nonce}:${p.nc}:${p.cnonce}:auth:${md5(`${req.method}:${p.uri}`)}`);
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const reply = (status, type, body, extra = {}) => setTimeout(() => { res.writeHead(status, { 'content-type': type, 'x-frame-options': 'sameorigin', ...extra }); res.end(body); }, delay);
    if (!authorised(req)) return reply(401, 'text/plain', 'login', { 'www-authenticate': `Digest realm="Camera", nonce="${nonce}", qop="auth"` });
    const cgi = url.pathname.replace('/-wvhttp-01-/', '');
    if (cgi === 'info.cgi') {
      const items = (url.searchParams.get('item') || '').split(',').filter(Boolean);
      const body = Object.entries(info).filter(([k]) => !items.length || items.some((i) => k === i || k.startsWith(`${i}.`))).map(([k, v]) => `${k}:=${v}`).join('\n');
      return reply(200, 'text/plain', `timestamp=1\n${body}\n`, { 'livescope-status': '0' });
    }
    if (cgi === 'control.cgi') {
      log.push(decodeURIComponent(url.search.slice(1)));
      return reply(200, 'text/plain', '', { 'livescope-status': control(url.searchParams) });
    }
    if (cgi === 'preset/set') {
      log.push(`preset/set ${decodeURIComponent(url.search.slice(1))}`);
      // As in Canon's specification: a part is saved, removed or left as it is. Position is removed when it is not mentioned.
      const q = url.searchParams;
      const n = q.get('p');
      const ask = Object.fromEntries(Object.keys(PARTS).map((k) => [k, q.get(k) ?? q.get('all') ?? (k === 'ptz' ? 'disabled' : 'ignored')]));
      if (!n) return reply(200, 'text/plain', '', { 'livescope-status': '406 Parameter Missing' });
      if (Object.values(ask).some((v) => !['enabled', 'disabled', 'ignored'].includes(v)) || ask.ptz === 'ignored') return reply(200, 'text/plain', '', { 'livescope-status': '403 Invalid Parameter Value' });
      if (q.has('name')) info[`p.${n}.name.utf8`] = q.get('name');
      saved[n] ??= {};
      for (const [k, v] of Object.entries(ask)) {
        if (v === 'ignored') continue;
        info[`p.${n}.content.${k}`] = v;
        if (v === 'enabled') saved[n][k] = Object.fromEntries(PARTS[k].map((s) => [`c.1.${s}`, info[`c.1.${s}`]])); else delete saved[n][k];
      }
      if (ask.ptz === 'enabled') for (const [k, max] of Object.entries(SPEEDS)) info[`p.${n}.${k}.speed`] = q.get(`${k}.speed`) ?? String(max);
      info[`p.${n}.content`] = Object.keys(PARTS).some((k) => info[`p.${n}.content.${k}`] === 'enabled') ? 'enabled' : 'disabled';
      return reply(200, 'text/plain', '', { 'livescope-status': '0' });
    }
    if (cgi === 'video.cgi') {
      res.writeHead(200, { 'content-type': 'multipart/x-mixed-replace;boundary=boundary' });
      let i = 0;
      const push = () => { const f = FRAMES[i++ % FRAMES.length]; res.write(`--boundary\r\nContent-Type: image/jpeg\r\nContent-Length: ${f.length}\r\n\r\n`); res.write(f); res.write('\r\n'); };
      push();
      const t = setInterval(push, 100);
      streams.add(res);
      return res.on('close', () => { clearInterval(t); streams.delete(res); });
    }
    if (url.pathname === '/') return reply(307, 'text/plain', '', { location: '/pages/' });
    if (url.pathname === '/pages/') return reply(200, 'text/html', `<title>Setting Page</title><body style="font:20px sans-serif;padding:40px"><h1>Simulated ${model} settings page</h1><a href="https://example.com/">Outside link</a></body>`);
    return reply(404, 'text/plain', 'not found');
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve({
      info, log, motion, streams, address: `${host}:${server.address().port}`,
      stop: () => new Promise((done) => { clearInterval(tick); server.closeAllConnections(); server.close(done); })
    }));
  });
}

module.exports = { fakeCamera };

if (require.main === module) {
  const models = ['CR-N300', 'CR-N300', 'CR-N100', 'CR-N100'];
  Promise.all(models.map((model, i) => fakeCamera({ port: 8101 + i, model }))).then((cams) => {
    console.log('Simulated cameras are running. Add these addresses in the app:');
    cams.forEach((c) => console.log(`  ${c.address}`));
  });
}
