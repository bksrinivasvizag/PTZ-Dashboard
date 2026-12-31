'use strict';
// The part of phone control that runs in the app: who gets in, what is let through, and the pictures.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { Remote, networks, newKey } = require('../src/remote');
const { Pictures, readPictures } = require('../src/pictures');
const { CameraClient } = require('../src/camera');
const { fakeCamera } = require('./fake-camera');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 4000) { const end = Date.now() + ms; while (!(await fn())) { if (Date.now() > end) throw new Error(`Timed out: ${what}`); await wait(10); } }

/** A running server with one key, and a page's way of talking to it. */
async function withRemote(fn, more = {}) {
  const done = [];
  const key = newKey();
  const remote = new Remote({ host: '127.0.0.1', start: () => ({ hello: 1 }), picture: async () => null, calls: { 'camera:send': (phone, ...args) => { done.push([phone.id, ...args]); return 'sent'; }, 'camera:active': (phone, id) => { phone.active = id; } }, ...more });
  const port = await remote.open(key, 0);
  const url = `http://127.0.0.1:${port}/`;
  const stop = new AbortController();
  const get = (path, headers = {}, options = {}) => fetch(url + path, { headers, ...options });
  /** Opens the line on which the app tells what is new. Returns what came so far. */
  const page = async (id, k = key) => {
    const r = await fetch(`${url}events?k=${k}&id=${id}`, { signal: stop.signal });
    const got = { text: '', status: r.status, ended: false };
    (async () => { const t = new TextDecoder(); for await (const part of r.body) got.text += t.decode(part, { stream: true }); })().catch(() => {}).finally(() => { got.ended = true; });
    return got;
  };
  const call = async (body, k = key) => (await get('call', { 'x-key': k }, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) })).json();
  try { await fn({ remote, key, get, page, call, done, port }); } finally { stop.abort(); await remote.close(); }
}

test('only the page itself is given without the code', () => withRemote(async ({ get, page, key }) => {
  const home = await get('');
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(home.headers.get('referrer-policy'), 'no-referrer');
  const html = await home.text();
  for (const [, file] of html.matchAll(/(?:src|href)="([^"]+)"/g)) assert.equal((await get(file)).status, 200, file);
  for (const file of ['node_modules/htm/preact/standalone.module.js', 'font/400.woff2', 'font/500.woff2', 'font/600.woff2', 'font/title.woff2']) assert.equal((await get(file)).status, 200, file);
  for (const path of ['check', 'events?id=a', 'picture/a', 'call', 'package.json', 'src/main.js', '..%2f..%2fpackage.json', 'constructor', '__proto__']) assert.equal((await get(path)).status, 401, path);
  for (const wrong of ['', 'x', key.slice(1), `${key}x`, key.toUpperCase()]) assert.equal((await get('check', { 'x-key': wrong })).status, 401);
  assert.equal((await page('a', 'wrong')).status, 401);
  assert.equal((await get('check', { 'x-key': key })).status, 204);
  assert.equal((await get('package.json', { 'x-key': key })).status, 404, 'the code gives no other files');
  assert.equal((await get('%E0%A4%A', { 'x-key': key })).status, 404);
}));

test('the code is long and always new', () => {
  const keys = Array.from({ length: 50 }, newKey);
  assert.equal(new Set(keys).size, 50);
  assert.ok(keys.every((k) => /^[\w-]{20}$/.test(k)));
});

test('a file that the phone already has is not sent again', () => withRemote(async ({ get }) => {
  const tag = (await get('phone/app.js')).headers.get('etag');
  assert.equal((await get('phone/app.js', { 'if-none-match': tag })).status, 304);
  assert.equal((await get('phone/app.js', { 'if-none-match': '"old"' })).status, 200);
}));

test('commands: only the allowed ones, only from a page that is connected', () => withRemote(async ({ call, page, done }) => {
  const go = { id: 'p1', n: 1, name: 'camera:send', args: ['cam', 'home'] };
  assert.equal((await call(go)).ok, false, 'not connected yet');
  const p1 = await page('p1');
  await until('the start', () => p1.text.includes('event: start\ndata: {"hello":1}'));
  assert.deepEqual(await call(go), { ok: true, value: 'sent' });
  assert.deepEqual(done, [['p1', 'cam', 'home']]);
  for (const name of ['camera:save', 'camera:remove', 'backup:save', 'constructor', '__proto__', 'toString']) assert.equal((await call({ ...go, n: 2, name })).ok, false, name);
  for (const bad of ['', 'null', '[]', '{', '"x"', JSON.stringify({ ...go, n: 3, args: 'home' }), JSON.stringify({ ...go, args: [], n: 'x'.repeat(30000) })]) assert.equal((await call(bad)).ok, false, bad.slice(0, 20));
  assert.equal(done.length, 1);
  const wrong = await call({ ...go, n: 9 }, 'wrong');
  assert.equal(wrong.ok, false);
  assert.equal(done.length, 1);
}));

test('a command that arrives late does not undo a newer one', () => withRemote(async ({ call, page, done }) => {
  await page('p1'); await page('p2');
  const send = (id, n, ...args) => call({ id, n, name: 'camera:send', args });
  await send('p1', 5, 'cam', 'stopMove');
  assert.deepEqual(await send('p1', 4, 'cam', 'move', { x: 1 }), { ok: true, late: true });
  assert.deepEqual(await send('p1', 5, 'cam', 'stopMove'), { ok: true, late: true }, 'the same one twice');
  await send('p1', 3, 'cam', 'zoom', { dir: 1 }); // another kind
  await send('p1', 2, 'other', 'move', { x: 1 }); // another camera
  await send('p2', 1, 'cam', 'move', { x: 1 }); // another phone
  await send('p1', 9, 'cam', 'exposureValue', { what: 'gain', value: 1 });
  await send('p1', 8, 'cam', 'exposureValue', { what: 'iris', value: 1 }); // another setting
  assert.deepEqual(done.map(([id, cam, name, a]) => [id, cam, name, a?.what].filter(Boolean).join(' ')), ['p1 cam stopMove', 'p1 cam zoom', 'p1 other move', 'p2 cam move', 'p1 cam exposureValue gain', 'p1 cam exposureValue iris']);
}));

test('phones: counted while they are there, told what is new, and shut out by a new code', () => withRemote(async ({ remote, call, page, get, key, port }) => {
  const a = await page('a');
  const b = await page('b');
  assert.equal(remote.phones.size, 2);
  await call({ id: 'a', n: 1, name: 'camera:active', args: ['cam'] });
  assert.deepEqual([remote.watches('cam'), remote.watches('other')], [true, false]);
  remote.send('status', { id: 'cam' });
  await until('both are told', () => [a, b].every((p) => p.text.includes('event: status\ndata: {"id":"cam"}')));
  await page('a'); // the same page connects again
  await until('its old line ends', () => a.ended);
  assert.equal(remote.phones.size, 2);
  assert.equal(remote.watches('cam'), true);
  const next = newKey();
  assert.equal(await remote.open(next, port), port, 'the same port again');
  await until('everyone is out', () => b.ended && !remote.phones.size);
  assert.equal((await get('check', { 'x-key': key })).status, 401);
  assert.equal((await get('check', { 'x-key': next })).status, 204);
}));

test('when the port is taken, another one is used', () => withRemote(async ({ port }) => {
  const other = new Remote({ host: '127.0.0.1', start: () => ({}), calls: {}, picture: async () => null });
  try { assert.notEqual(await other.open(newKey(), port), port); } finally { await other.close(); }
}));

test('networks: real ones first, then ZeroTier, then those inside the computer', () => {
  const ip = (address, more) => [{ family: 'IPv6', address: 'fe80::1' }, { family: 'IPv4', address, internal: false, ...more }];
  const list = networks({
    'vEthernet (WSL)': ip('172.20.0.1'), 'ZeroTier One [abc]': ip('10.1.1.1'), feth3: ip('10.1.1.2'), lo: ip('127.0.0.1', { internal: true }), Broken: ip('169.254.3.3'), 'Wi-Fi': ip('192.168.1.5'), en0: [...ip('192.168.1.6'), ...ip('192.168.2.6')], empty: undefined
  });
  assert.deepEqual(list.map((n) => `${n.name} ${n.address}`), ['Wi-Fi 192.168.1.5', 'Network 192.168.1.6', 'Network 192.168.2.6', 'ZeroTier 10.1.1.1', 'ZeroTier 10.1.1.2', 'vEthernet (WSL) 172.20.0.1']);
  assert.equal(new Set(list.map((n) => n.id)).size, list.length);
});

// ---- Pictures ----
test('pictures are cut out of what the camera sends, with and without their length', async () => {
  const pics = [Buffer.from([0xff, 0xd8, 1, 13, 10, 45, 45, 2, 0xff, 0xd9]), Buffer.from([0xff, 0xd8, 9, 0xff, 0xd9]), Buffer.from([0xff, 0xd8, 7, 7, 0xff, 0xd9])];
  for (const length of [true, false]) for (const size of [1, 7, 1000]) {
    const all = Buffer.concat([...pics.flatMap((p) => [Buffer.from(`--boundary\r\nContent-Type: image/jpeg\r\n${length ? `Content-Length: ${p.length}\r\n` : ''}\r\n`), p, Buffer.from('\r\n')]), Buffer.from('--boundary\r\n')]);
    const got = [];
    const stream = Readable.from(Array.from({ length: Math.ceil(all.length / size) }, (_, i) => all.subarray(i * size, (i + 1) * size)));
    readPictures(stream, 'boundary', (p) => got.push(p));
    await new Promise((r) => stream.on('end', r));
    assert.deepEqual(got, pics, `length ${length}, ${size} at a time`);
  }
});

/** Pictures from cameras that the test plays itself. */
function played(times) {
  const cams = [];
  const pictures = new Pictures({ times, shrink: (jpeg, w) => Buffer.from(`${jpeg} at ${w}`), open: (id, take, ended) => { const cam = { id, take: (t) => take(Buffer.from(t)), ended, closed: false }; cams.push(cam); return () => { cam.closed = true; }; } });
  return { cams, pictures };
}

test('a camera is opened once for everyone, and closed when nobody looks any more', async () => {
  const { cams, pictures } = played({ leave: 150 });
  const both = Promise.all([pictures.get('a', 1280), pictures.get('a', 300)]);
  await wait(5);
  cams[0].take('one');
  const [big, small] = await both;
  assert.deepEqual([big.seq, String(big.jpeg), String(small.jpeg)], [1, 'one', 'one at 320']);
  assert.equal(String((await pictures.get('a', 961)).jpeg), 'one', 'never enlarged');
  let next = null;
  pictures.get('a', 1280, 3).then((p) => { next = p; });
  cams[0].take('two'); await wait(5);
  assert.equal(next, null, 'waits for the picture that was asked for');
  cams[0].take('three'); await wait(5);
  assert.equal(String(next.jpeg), 'three');
  assert.equal(cams.length, 1);
  await until('closed', () => cams[0].closed);
  assert.equal(pictures.cams.size, 0);
  pictures.get('a', 1280); await wait(5);
  assert.equal(cams.length, 2, 'opened again for the next one');
  pictures.drop();
});

test('a camera that stops sending is opened again, and an old picture is never shown as live', async () => {
  const { cams, pictures } = played({ wait: 300, old: 100, leave: 400 });
  pictures.get('a', 1280); await wait(5);
  cams[0].take('one');
  await wait(130);
  const late = pictures.get('a', 1280);
  await until('opened again', () => cams.length > 1);
  assert.equal(cams[0].closed, true);
  cams.at(-1).take('new');
  assert.equal(String((await late).jpeg), 'new');
  await wait(130);
  assert.equal(await pictures.get('a', 1280), null, 'nothing new came');
  const lost = pictures.get('a', 1280);
  pictures.drop('a');
  assert.equal(await lost, null, 'removed from the list');
  assert.ok(cams.every((c) => c.closed));
});

test('live pictures from a camera, with a login that has to be renewed', async () => {
  const login = { username: 'operator', password: 'test-only' };
  for (const [camLogin, use, works] of [[null, {}, true], [login, login, true], [login, { ...login, password: 'wrong' }, false]]) {
    const cam = await fakeCamera({ login: camLogin });
    const client = new CameraClient({ address: cam.address, ...use });
    let n = 0, ended = false;
    const close = client.live((jpeg) => { n++; assert.deepEqual([jpeg[0], jpeg[1], jpeg.at(-2), jpeg.at(-1)], [0xff, 0xd8, 0xff, 0xd9]); }, () => { ended = true; });
    if (works) {
      await until('pictures', () => n > 2);
      close();
      await until('the camera is let go', () => cam.streams.size === 0);
      assert.equal(ended, false);
    } else { await until('it ends', () => ended); assert.equal(n, 0); }
    client.close();
    await cam.stop();
  }
});

test('live pictures end when the camera is switched off', async () => {
  const cam = await fakeCamera();
  const client = new CameraClient({ address: cam.address });
  let n = 0, ended = 0;
  client.live(() => { n++; }, () => { ended++; });
  await until('pictures', () => n > 1);
  await cam.stop();
  await until('it ends', () => ended === 1);
  client.close();
});
