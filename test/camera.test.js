'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { CameraClient, parseAddress, decodeText, buildCommand, zoomToPercent, percentToZoom } = require('../src/camera');
const { Store } = require('../src/store');
const { ownKey } = require('../src/own-key');
const { fakeCamera } = require('./fake-camera');
const { addressOf, findCameras } = require('../src/discover');
const { offlineHelp } = require('../src/camera');
const { setId } = require('../build/mac-id');

const secret = { encrypt: async (t) => Buffer.from(t).toString('base64'), decrypt: async (t) => Buffer.from(t, 'base64').toString() };
const tempFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ptz-')), 'cameras.json');

async function withCamera(options, fn) {
  const cam = await fakeCamera(options);
  const client = new CameraClient({ address: cam.address, ...(options.use || {}) });
  try { await fn(cam, client); } finally { client.close(); await cam.stop(); }
}

test('addresses', () => {
  assert.deepEqual(parseAddress(' 192.168.1.50 '), { host: '192.168.1.50', port: 80 });
  assert.deepEqual(parseAddress('10.0.0.5:8080'), { host: '10.0.0.5', port: 8080 });
  for (const bad of ['', '1.2.3', '300.1.1.1', 'http://1.2.3.4', '1.2.3.4/x', '1.2.3.4:99999', 'camera']) assert.equal(parseAddress(bad), null, bad);
});

test('a Mac that may be blocking the app says where to allow it', () => {
  assert.match(offlineHelp('EHOSTUNREACH', 'darwin'), /Local Network/);
  assert.equal(offlineHelp('ECONNREFUSED', 'darwin'), null);
  assert.equal(offlineHelp('EHOSTUNREACH', 'win32'), null);
});

test('the Mac app gets its own fixed ID and nothing else changes', () => {
  const file = Buffer.alloc(100, 7);
  file.writeUInt32LE(0xfeedfacf, 0); file.writeUInt32LE(2, 16);
  file.writeUInt32LE(0x19, 32); file.writeUInt32LE(16, 36);
  file.writeUInt32LE(0x1b, 48); file.writeUInt32LE(24, 52);
  const before = Buffer.from(file);
  assert.equal(setId(file, 'a'), '07'.repeat(16));
  const first = file.toString('hex', 56, 72);
  assert.notEqual(first, '07'.repeat(16));
  assert.deepEqual([file.subarray(0, 56), file.subarray(72)], [before.subarray(0, 56), before.subarray(72)]);
  setId(file, 'b'); assert.notEqual(file.toString('hex', 56, 72), first);
  setId(file, 'a'); assert.equal(file.toString('hex', 56, 72), first);
  assert.throws(() => setId(Buffer.alloc(100), 'a'));
});

test('only Canon cameras are picked from network announcements', () => {
  assert.equal(addressOf({ name: 'canon-7438B7000000', addresses: ['fe80::1', '10.0.0.5'], port: 80 }), '10.0.0.5');
  assert.equal(addressOf({ name: 'canon-7438B7000000', addresses: ['10.0.0.5'], port: 8080 }), '10.0.0.5:8080');
  assert.equal(addressOf({ name: 'Office printer', addresses: ['10.0.0.6'], port: 80 }), null);
  assert.equal(addressOf({ name: 'canon-7438B7000000', addresses: ['fe80::1'], port: 80 }), null);
});

test('a scan reads model and name, keeps earlier cameras that answer, and drops those that do not', async () => {
  const cams = await Promise.all([{ name: 'Room-2 Right', model: 'CR-N100' }, {}].map((o) => fakeCamera(o)));
  const mine = (await findCameras({ waitMs: 60, again: [...cams.map((c) => c.address), '127.0.0.1:9'] })).filter((f) => f.address.startsWith('127.'));
  assert.deepEqual(mine.sort((a, b) => a.model.localeCompare(b.model)), [
    { address: cams[0].address, model: 'CR-N100', name: 'Room-2 Right' }, { address: cams[1].address, model: 'CR-N300', name: '' }]);
  assert.deepEqual(cams.map((c) => c.log.length), [0, 0], 'a scan must never send a command');
  await Promise.all(cams.map((c) => c.stop()));
});

test('preset names written in octal are decoded', () => {
  assert.equal(decodeText('Full Stage'), 'Full Stage');
  assert.equal(decodeText('A\\40B'), 'A B');
  assert.equal(decodeText('తెలుగు'), 'తెలుగు');
});

test('zoom percentage goes both ways', () => {
  assert.equal(zoomToPercent(6560, 360, 6560), 0);
  assert.equal(zoomToPercent(360, 360, 6560), 100);
  for (const p of [0, 25, 50, 75, 100]) assert.ok(Math.abs(zoomToPercent(percentToZoom(p, 360, 6560), 360, 6560) - p) <= 1);
});

test('reads the camera state', () => withCamera({}, async (cam, client) => {
  const s = await client.refresh();
  assert.equal(s.model, 'CR-N300');
  assert.equal(s.video, 'jpg:1280x720');
  assert.equal(s.iris.value, 260);
  assert.equal(s.shutter.mode, 'speed');
  assert.equal(s.focus.percent, 88, 'focus runs from near (0) to far (100)');
  assert.equal(s.presets.length, 9);
  assert.equal(s.presets[7].name, 'Preset 8');
  assert.equal(s.freeSlot, 10);
  const quick = await client.refresh(false);
  assert.equal(quick.presets.length, 9, 'a quick refresh keeps the presets');
}));

test('a preset saved without a name gets its number', () => withCamera({}, async (cam, client) => {
  cam.info['p.2.name.utf8'] = '$NA';
  assert.deepEqual((await client.refresh()).presets.slice(0, 3).map((p) => p.name), ['Murli', 'Preset 2', 'Center']);
}));

test('sends the right commands', () => withCamera({}, async (cam, client) => {
  await client.refresh();
  await client.send('move', { x: -1, y: 1, speed: 6 });
  await client.send('stopMove');
  await client.send('zoom', { dir: 1, speed: 13 });
  await client.send('zoom', { dir: 0 });
  await client.send('focusMode', { mode: 'manual' });
  await client.send('focus', { dir: -1 });
  await client.send('focus', { dir: 0 });
  await client.send('exposureMode', { what: 'iris', mode: 'manual' });
  await client.refresh();
  await client.send('exposureValue', { what: 'iris', value: 400 });
  await client.send('exposureValue', { what: 'shutter', value: 100 });
  await client.send('wbMode', { mode: 'daylight' });
  await client.send('kelvin', { value: 5600 });
  await client.send('tint', { value: -3 });
  await client.send('black', { value: 25 });
  await client.send('preset', { n: 2 });
  await client.send('savePreset', { label: 'Choir & Band', parts: ['ptz', 'focus', 'exp', 'wb', 'cp', 'is'] });
  assert.deepEqual(cam.log, [
    'pan=left&pan.speed.dir=600&tilt=up&tilt.speed.dir=600', 'pan=stop&tilt=stop', 'zoom=tele&zoom.speed.dir=16', 'zoom=stop',
    'focus=manual', 'focus.action=near', 'focus.action=stop', 'c.1.me.diaphragm.mode=manual', 'c.1.me.diaphragm=400', 'c.1.me.shutter=100',
    'c.1.wb=daylight', 'c.1.wb.kelvin=5600', 'c.1.wb.kelvin.cc=-3', 'c.1.blacklevel=25', 'p=2', 'preset/set p=10&name=Choir & Band&all=enabled'
  ]);
  const s = await client.refresh();
  assert.equal(s.presets.at(-1).name, 'Choir & Band');
  assert.equal(s.freeSlot, 11);
}));

test('a preset holds only what was chosen, and recalling it changes only that', () => withCamera({}, async (cam, client) => {
  await client.refresh();
  await client.send('wbMode', { mode: 'tungsten' });
  await client.refresh();
  await client.send('savePreset', { n: 3, label: 'Color', parts: ['wb', 'cp'] }); // held a position before
  assert.equal(cam.log.at(-1), 'preset/set p=3&name=Color&ptz=disabled&focus=disabled&exp=disabled&wb=enabled&cp=enabled&is=disabled');
  const s = await client.refresh();
  assert.deepEqual(s.presets.filter((p) => [2, 3].includes(p.n)), [{ n: 2, name: 'Full Stage', holds: ['ptz'], speed: '' }, { n: 3, name: 'Color', holds: ['wb', 'cp'], speed: '' }]);
  assert.equal(s.presets.length, 9, 'no other preset was added or removed');
  await client.send('wbMode', { mode: 'daylight' });
  const at = cam.info['c.1.pan'];
  await client.send('preset', { n: 3 });
  assert.deepEqual([cam.info['c.1.wb'], cam.info['c.1.pan']], ['tungsten', at], 'a color preset must not move the camera');
}));

test('saving a new position keeps the slow recall speed of a preset', () => withCamera({}, async (cam, client) => {
  // The speeds a real CR-N100 reports for a preset at full speed, then the same preset made slower.
  const real = { 'pan.speed': '30000', 'tilt.speed': '18000', 'zoom.speed': '15', 'ptz.speed': '100' };
  for (const n of [1, 2]) for (const [k, v] of Object.entries(real)) cam.info[`p.${n}.${k}`] = v;
  cam.info['p.2.ptz.speed'] = '40';
  await client.refresh();
  for (const n of [1, 2]) await client.send('savePreset', { n, label: 'x', parts: ['ptz'] });
  assert.deepEqual(cam.log.map((l) => l.split('is=disabled')[1]), ['', '&ptz.speed=40']);
  assert.deepEqual([cam.info['p.1.ptz.speed'], cam.info['p.2.ptz.speed']], ['100', '40']);
  await client.send('savePreset', { n: 2, label: 'x', parts: ['wb'] });
  assert.ok(!cam.log.at(-1).includes('speed'), 'without a position there is no speed to keep');
}));

test('manual iris also leaves full auto exposure', () => withCamera({}, async (cam, client) => {
  cam.info['c.1.shooting'] = 'fullauto';
  const s = await client.refresh();
  assert.equal(s.iris.mode, 'auto');
  assert.equal(s.shutter.mode, 'auto');
  await client.send('exposureMode', { what: 'iris', mode: 'manual' });
  assert.equal(cam.log[0], 'c.1.shooting=manual&c.1.exp=manual&c.1.me.diaphragm.mode=manual');
}));

test('shutter values follow the shutter mode', () => withCamera({}, async (cam, client) => {
  cam.info['c.1.me.shutter.mode'] = 'angle';
  let s = await client.refresh();
  assert.equal(s.shutter.value, 18000);
  await client.send('exposureValue', { what: 'shutter', value: 9000 });
  cam.info['c.1.me.shutter.mode'] = 'clearscan';
  s = await client.refresh();
  assert.deepEqual(s.shutter.choices, { min: 2500, max: 25040, step: 10 });
  await client.send('exposureValue', { what: 'shutter', value: 3000 });
  assert.deepEqual(cam.log, ['c.1.me.angle=9000', 'c.1.me.clearscan=3000']);
}));

test('refuses values and commands the camera does not offer', () => withCamera({}, async (cam, client) => {
  await client.refresh();
  await assert.rejects(client.send('exposureValue', { what: 'iris', value: 400 }), /manual first/);
  await assert.rejects(client.send('exposureValue', { what: 'shutter', value: 51 }), /range/);
  await assert.rejects(client.send('exposureMode', { what: 'pan', mode: 'manual' }), /not available/);
  await assert.rejects(client.send('wbMode', { mode: 'x&p=1' }), /not available/);
  await assert.rejects(client.send('preset', { n: 50 }), /empty/);
  await assert.rejects(client.send('savePreset', { label: '  ', parts: ['ptz'] }), /name/);
  await assert.rejects(client.send('savePreset', { n: 1, label: 'Murli', parts: [] }), /at least one/);
  await assert.rejects(client.send('savePreset', { n: 1, label: 'Murli', parts: ['ptz=enabled&cmd'] }), /at least one/);
  await assert.rejects(client.send('savePreset', { n: 50, label: 'Murli', parts: ['ptz'] }), /empty/);
  await assert.rejects(client.send('reboot'), /Unknown/);
  assert.deepEqual(cam.log, []);
  assert.throws(() => buildCommand('preset', { n: '1&x=2' }, client.state), /not valid/);
}));

test('speeds are in degrees per second and percent, within what the camera can do', () => withCamera({}, async (cam, client) => {
  const state = await client.refresh();
  const sent = (name, args) => Number(buildCommand(name, args, client.state).path.match(/speed\.dir=(\d+)/)[1]);
  assert.deepEqual([3, 6, 20, 50, 0.5, 100, 500, 0.01].map((speed) => sent('move', { x: 1, y: 0, speed })), [300, 600, 2000, 5000, 50, 10000, 10000, 20]);
  assert.deepEqual([13, 38, 79, 100, 900, 0.1].map((speed) => sent('zoom', { dir: 1, speed })), [16, 48, 100, 127, 127, 1]);
  for (const speed of [undefined, NaN, '9&x=1', -5, 0]) assert.deepEqual([sent('move', { x: 1, y: 0, speed }), sent('zoom', { dir: -1, speed })], [600, 48]);
  // A slower camera: its own maximum, for each direction.
  Object.assign(cam.info, { 'c.1.pan.speed.max': '6000', 'c.1.tilt.speed.max': '4000', 'c.1.zoom.speed.max': '15' });
  await client.refresh();
  assert.match(buildCommand('move', { x: 1, y: 1, speed: 100 }, client.state).path, /pan\.speed\.dir=6000&tilt=up&tilt\.speed\.dir=4000/);
  assert.deepEqual([13, 38, 79, 100].map((speed) => sent('zoom', { dir: 1, speed })), [1, 5, 11, 15]);
  assert.deepEqual(state.speeds, { pan: { min: 20, max: 10000 }, tilt: { min: 20, max: 10000 }, zoom: { min: 0, max: 127 } });
}));

test('tint and black level: only what the camera allows', () => withCamera({}, async (cam, client) => {
  let s = await client.refresh();
  assert.deepEqual([s.tint, s.black], [{ value: 0, choices: { min: -20, max: 20, step: 1 } }, { value: 0, choices: { min: -250, max: 250, step: 5 } }]);
  for (const [name, value] of [['tint', 21], ['tint', 1.5], ['black', -255], ['black', '5']]) await assert.rejects(client.send(name, { value }), /range|not valid/);
  await client.send('tint', { value: 12 }); await client.send('wbMode', { mode: 'daylight' }); s = await client.refresh();
  assert.deepEqual(s.tint, { value: 5, choices: { min: -5, max: 5, step: 1 } }, 'daylight has a smaller range');
  await client.send('wbMode', { mode: 'manual' }); await client.refresh();
  await assert.rejects(client.send('tint', { value: 1 })); assert.equal(cam.info['c.1.wb.kelvin.cc'], '5', 'the camera refuses it while white balance is manual');
  await client.send('wbMode', { mode: 'auto' }); await client.send('tint', { value: 2 }); // right after it, before the app has looked again
  assert.equal(cam.info['c.1.wb.kelvin.cc'], '2');
  for (const k of ['wb.kelvin.cc', 'blacklevel']) delete cam.info[`c.1.${k}`]; // a camera without them
  s = await client.refresh(); assert.deepEqual([s.tint, s.black], [null, null]);
  await assert.rejects(client.send('black', { value: 0 }), /can't be set/);
}));

test('a stop replaces a move that is still waiting, and nothing moves afterwards', () => withCamera({ delay: 60 }, async (cam, client) => {
  await client.refresh();
  const sent = [client.send('move', { x: 1, y: 0, speed: 20 })];
  for (let i = 0; i < 10; i++) sent.push(client.send('move', { x: 1, y: 1, speed: 20 }));
  sent.push(client.send('stopMove'));
  await Promise.all(sent);
  assert.equal(cam.log.length, 2);
  assert.equal(cam.log.at(-1), 'pan=stop&tilt=stop');
  assert.equal(cam.motion.pan, 0);
}));

/** Passes everything on to the camera, except that the next `drop.n` requests matching `drop.what` lose their connection. */
async function losing(cam, drop, fn) {
  const [host, port] = cam.address.split(':');
  const proxy = http.createServer((q, r) => {
    if (drop.n > 0 && drop.what.test(q.url)) { drop.n--; q.socket.destroy(); return; }
    q.pipe(http.request({ host, port, path: q.url, headers: q.headers }, (a) => { r.writeHead(a.statusCode, a.headers); a.pipe(r); }));
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  const client = new CameraClient({ address: `127.0.0.1:${proxy.address().port}` });
  try { await fn(client); } finally { client.close(); proxy.closeAllConnections(); proxy.close(); }
}

test('a stop that gets lost is sent again until the camera takes it', () => withCamera({}, (cam) => {
  const drop = { n: 0, what: /=stop/ };
  return losing(cam, drop, async (client) => {
    await client.refresh();
    for (const [start, args, stop, stopArgs, axis] of [['move', { x: 1, y: 0 }, 'stopMove', {}, 'pan'], ['zoom', { dir: 1 }, 'zoom', { dir: 0 }, 'zoom']]) {
      drop.n = 0; await client.send(start, args); assert.ok(cam.motion[axis] !== 0);
      drop.n = 4; await client.send(stop, stopArgs); assert.equal(cam.motion[axis], 0, `${axis} is still moving`);
    }
    // Another movement right after a lost stop wins: no late stop may interrupt it.
    await client.send('move', { x: 1, y: 0 }); drop.n = 3; const lost = client.send('stopMove'); await new Promise((r) => setTimeout(r, 30));
    drop.what = /never/; await client.send('move', { x: -1, y: 1 }); await lost; await new Promise((r) => setTimeout(r, 300));
    assert.ok(cam.motion.pan < 0, 'a late stop interrupted the new movement');
    // Other commands are not repeated.
    await client.send('stopMove'); Object.assign(drop, { n: 9, what: /p=2/ }); await assert.rejects(client.send('preset', { n: 2 }), /not answering/); assert.ok(drop.n >= 7);
  });
}));

test('stopAll stops movement, zoom and focus', () => withCamera({}, async (cam, client) => {
  cam.info['c.1.focus'] = 'manual';
  await client.refresh();
  await Promise.all([client.send('move', { x: 1, y: 1 }), client.send('zoom', { dir: 1 }), client.send('focus', { dir: 1 })]);
  await client.stopAll();
  assert.deepEqual(cam.motion, { pan: 0, tilt: 0, zoom: 0, focus: 0 });
}));

test('camera login', async () => {
  const login = { username: 'operator', password: 'test-only' };
  await withCamera({ login }, (cam, client) => assert.rejects(client.refresh(), { code: 'login' }));
  await withCamera({ login, use: { username: 'operator', password: 'wrong' } }, (cam, client) => assert.rejects(client.refresh(), { code: 'login', message: /not accepted/ }));
  await withCamera({ login, use: login }, async (cam, client) => {
    await client.refresh();
    await client.send('stopMove');
    assert.equal(cam.log.length, 1);
  });
});

test('a camera that is switched off is reported as offline', async () => {
  const cam = await fakeCamera();
  await cam.stop();
  const client = new CameraClient({ address: cam.address });
  await assert.rejects(client.refresh(), { code: 'offline' });
  client.close();
});

test('camera list: add, check, order, halls', () => {
  const s = new Store(tempFile(), secret);
  const hall = s.data.halls[0].id;
  assert.throws(() => s.saveCamera({ name: '', address: '10.0.0.1', hall }), /name/);
  assert.throws(() => s.saveCamera({ name: 'A', address: '999.1.1.1', hall }), /IP address/);
  const a = s.saveCamera({ name: 'A', address: '10.0.0.1', hall });
  assert.throws(() => s.saveCamera({ name: 'B', address: '10.0.0.1:80', hall }), /already/);
  const b = s.saveCamera({ name: 'B', address: '10.0.0.2', hall });
  s.moveCamera(b, -1);
  assert.deepEqual(s.data.cams.map((c) => c.id), [b, a]);
  assert.throws(() => s.removeHall(hall), /cameras/);
  const two = s.saveHall({ name: 'Hall 2' });
  assert.throws(() => s.saveHall({ name: 'hall 2' }), /already/);
  s.removeHall(two);
  assert.deepEqual(new Store(s.file, secret).data, s.data, 'the list survives a restart');
});

test('camera list: passwords are encrypted, hidden and never exported', async () => {
  const s = new Store(tempFile(), secret);
  const hall = s.data.halls[0].id;
  const id = s.saveCamera({ name: 'A', address: '10.0.0.1', hall, username: 'operator', password: 'test-only' });
  assert.deepEqual(s.login(id), { username: 'operator', password: 'test-only' });
  await s.sealing;
  assert.ok(!fs.readFileSync(s.file, 'utf8').includes('test-only'));
  const later = new Store(s.file, secret);
  assert.equal(later.login(id), null);
  await later.unlock();
  assert.deepEqual(later.login(id), { username: 'operator', password: 'test-only' }, 'the login is there after opening the app again');
  assert.ok(!JSON.stringify(s.view()).includes('passwordEnc'));
  assert.ok(!/operator|password/i.test(s.exportText()));
  s.saveCamera({ id, name: 'A2', address: '10.0.0.1', hall, username: 'operator' });
  assert.equal(s.login(id).password, 'test-only', 'editing the name keeps the login');
  s.saveCamera({ id, name: 'A2', address: '10.0.0.9', hall, username: 'operator' });
  assert.equal(s.login(id), null, 'a new address does not get the old login');

  const none = new Store(tempFile(), { encrypt: async () => null, decrypt: async () => { throw new Error(); } });
  const n = none.saveCamera({ name: 'A', address: '10.0.0.1', hall: none.data.halls[0].id, username: 'u', password: 'test-only' });
  await none.sealing;
  assert.equal(none.login(n).password, 'test-only');
  assert.ok(!fs.readFileSync(none.file, 'utf8').includes('test-only'), 'without encryption it stays in memory only');
});

test('camera list: nothing waits while a Mac asks for permission, and a refusal does no harm', async () => {
  const s = new Store(tempFile(), secret);
  const hall = s.data.halls[0].id;
  const id = s.saveCamera({ name: 'A', address: '10.0.0.1', hall, username: 'operator', password: 'old' });
  await s.sealing;
  let answer;
  const asking = new Store(s.file, { ...secret, decrypt: () => new Promise((ok, no) => { answer = { ok, no }; }) });
  const done = asking.unlock();
  assert.ok(asking.locked.has(id));
  asking.saveCamera({ name: 'B', address: '10.0.0.2', hall }); // the list can be used meanwhile
  asking.saveCamera({ id, name: 'A', address: '10.0.0.1', hall, username: 'operator', password: 'new' });
  answer.ok('old');
  await done;
  assert.equal(asking.login(id).password, 'new', 'a late answer must not bring back the old password');
  await asking.sealing;

  const refused = new Store(s.file, { ...secret, decrypt: async () => { throw new Error('refused'); } });
  await refused.unlock();
  assert.deepEqual([refused.login(id), refused.locked.size, refused.data.cams.length], [null, 0, 2]);
  const next = new Store(s.file, secret);
  await next.unlock();
  assert.equal(next.login(id).password, 'new', 'the saved password is still there the next time');
});

test('own key: logins open without asking, and old ones are taken over once', async () => {
  const file = tempFile(); const keyFile = path.join(path.dirname(file), 'logins.key');
  let asked = 0;
  const keychain = { encrypt: secret.encrypt, decrypt: async (t) => { asked++; return secret.decrypt(t); } };
  const old = new Store(file, keychain); // as versions before 0.3.2 saved it
  const id = old.saveCamera({ name: 'A', address: '10.0.0.1', hall: old.data.halls[0].id, username: 'operator', password: 'tést-only ✓' });
  await old.sealing;

  const refused = new Store(file, ownKey(keyFile, { decrypt: async () => { throw new Error('refused'); } }));
  await refused.unlock();
  assert.equal(refused.login(id), null);
  assert.ok(!fs.existsSync(keyFile), 'a refusal changes nothing');

  const first = new Store(file, ownKey(keyFile, keychain));
  await first.unlock();
  assert.deepEqual([first.login(id).password, asked], ['tést-only ✓', 1]);
  for (let i = 0; i < 2; i++) {
    const later = new Store(file, ownKey(keyFile, keychain));
    await later.unlock();
    assert.deepEqual([later.login(id).password, asked], ['tést-only ✓', 1], 'the Keychain is not used again');
  }
  const saved = fs.readFileSync(file, 'utf8');
  assert.ok(!saved.includes('tést-only') && !saved.includes(fs.readFileSync(keyFile).toString('base64')));
  if (process.platform !== 'win32') assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600);

  // Another key, a damaged key and a changed password all fail without harm, and a new login works again.
  fs.writeFileSync(keyFile, 'damaged');
  const lost = new Store(file, ownKey(keyFile, keychain));
  await lost.unlock();
  assert.equal(lost.login(id), null);
  lost.saveCamera({ id, name: 'A', address: '10.0.0.1', hall: lost.data.halls[0].id, username: 'operator', password: 'new' });
  await lost.sealing;
  const back = new Store(file, ownKey(keyFile, keychain));
  await back.unlock();
  assert.deepEqual([back.login(id).password, asked], ['new', 1]);
  const own = ownKey(keyFile, keychain); const enc = await own.encrypt('x'); const raw = Buffer.from(enc.slice(5), 'base64'); raw[raw.length - 1] ^= 1;
  await assert.rejects(own.decrypt(enc.slice(0, 5) + raw.toString('base64')));
  assert.notEqual(enc, await own.encrypt('x'));
});

test('camera list: copy to another computer, and a damaged file', () => {
  const s = new Store(tempFile(), secret);
  s.saveCamera({ name: 'A', address: '10.0.0.1', hall: s.data.halls[0].id });
  const other = new Store(tempFile(), secret);
  other.importText(s.exportText());
  assert.equal(other.data.cams[0].name, 'A');
  assert.throws(() => other.importText('{"x":1}'), /not a PTZ Dashboard/);
  fs.writeFileSync(s.file, '{broken');
  const again = new Store(s.file, secret);
  assert.match(again.problem, /could not be read/);
  assert.ok(fs.readdirSync(path.dirname(s.file)).some((f) => f.includes('unreadable')), 'the damaged file is kept');
});
