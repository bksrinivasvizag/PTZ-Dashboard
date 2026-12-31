'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { lock, unlock, isBackup } = require('../src/backup');
const { Store } = require('../src/store');

/** Every computer encrypts with its own key. */
const computer = () => {
  const key = crypto.randomBytes(32);
  const cipher = (make, bytes) => { const c = make('aes-256-ctr', key, Buffer.alloc(16)); return Buffer.concat([c.update(bytes), c.final()]); };
  return { encrypt: async (t) => cipher(crypto.createCipheriv, Buffer.from(t)).toString('base64'), decrypt: async (t) => cipher(crypto.createDecipheriv, Buffer.from(t, 'base64')).toString() };
};
const tempFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ptz-')), 'cameras.json');
const PASS = 'test-backup-pass';

function filled(secret = computer()) {
  const s = new Store(tempFile(), secret);
  const one = s.data.halls[0].id, two = s.saveHall({ name: 'Hall 2' });
  s.saveCamera({ name: 'Stage', address: '10.0.0.1', hall: one, username: 'operator', password: 'test-only' });
  s.saveCamera({ name: 'Door', address: '10.0.0.2', hall: two, username: 'other', password: 'పాస్ "1"' });
  s.saveCamera({ name: 'Open', address: '10.0.0.3', hall: two });
  return s;
}

test('backup: everything arrives on another computer, and is encrypted with its own key there', async () => {
  const s = filled();
  const { data, without } = s.backup();
  assert.deepEqual(without, []);
  const file = await lock({ ...data, view: { share: 0.4 } }, PASS);
  assert.ok(isBackup(file)); assert.ok(!/test-only|operator|Stage|10\.0\.0/.test(file), 'nothing can be read in the file');
  const opened = await unlock(file, PASS);
  assert.deepEqual(opened.view, { share: 0.4 });

  const secret = computer(), other = new Store(tempFile(), secret);
  other.saveCamera({ name: 'Old', address: '10.0.0.1', hall: other.data.halls[0].id, username: 'old', password: 'old' });
  await other.sealing;
  other.restore(opened);
  const same = (a) => { assert.deepEqual(a.view(), s.view()); for (const c of s.data.cams) assert.deepEqual(a.login(c.id), s.login(c.id)); };
  same(other); await other.sealing;
  assert.ok(!fs.readFileSync(other.file, 'utf8').includes('test-only'));
  assert.ok(fs.readFileSync(`${other.file}.before-import`, 'utf8').includes('"Old"'), 'the old list is kept');
  const later = new Store(other.file, secret); await later.unlock(); same(later);
});

test('backup: a wrong or short password, a damaged file and a newer version', async () => {
  const file = await lock(filled().backup().data, PASS);
  await assert.rejects(unlock(file, 'wrong-password'), /does not open/); await assert.rejects(unlock(file, ''), /does not open/);
  for (const short of ['1234567', '', undefined]) await assert.rejects(lock({}, short), /at least 8/);
  const change = (p) => JSON.stringify({ ...JSON.parse(file), ...p });
  await assert.rejects(unlock(change({ data: `AAAA${JSON.parse(file).data.slice(4)}` }), PASS), /does not open/);
  await assert.rejects(unlock(change({ tag: JSON.parse(file).tag.slice(0, 8) }), PASS), /damaged/); await assert.rejects(unlock(change({ salt: null }), PASS), /damaged/);
  await assert.rejects(unlock(change({ version: 2 }), PASS), /newer version/);
  for (const text of ['{broken', '{}', '[]', filled().exportText()]) assert.equal(isBackup(text), false);
  // The same word, typed on Windows and on a Mac.
  assert.deepEqual(await unlock(await lock({ a: 1 }, 'caf\u00e9-caf\u00e9'), 'cafe\u0301-cafe\u0301'), { a: 1 });
});

test('backup: logins that could not be read are named, and one that is still being read never lands in a restored list', async () => {
  const secret = computer(), s = filled(secret);
  await s.sealing;
  const refused = new Store(s.file, { ...secret, decrypt: async () => { throw new Error('refused'); } });
  await refused.unlock();
  const { data, without } = refused.backup();
  assert.deepEqual(without, ['Stage', 'Door']); assert.ok(data.cams.every((c) => !('password' in c) && !('passwordEnc' in c)));

  let answer; const slow = new Store(s.file, { ...secret, decrypt: () => new Promise((ok) => { answer = ok; }) });
  slow.unlock(); assert.throws(() => slow.backup(), /still being read/);
  slow.restore({ ...data }); answer('test-only'); await new Promise((r) => setTimeout(r, 10));
  assert.ok(slow.data.cams.every((c) => slow.login(c.id) === null)); assert.deepEqual(slow.backup().without, ['Stage', 'Door']);
});
