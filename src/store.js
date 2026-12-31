'use strict';
// The hall and camera list, kept in one JSON file. Camera passwords are stored encrypted.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseAddress } = require('./camera');

const id = () => crypto.randomUUID().slice(0, 8);
const text = (v, max = 40) => String(v ?? '').trim().slice(0, max);

class Store {
  /** `secret` is { encrypt(text) -> string|null, decrypt(string) -> text }, both with a promise: a Mac may have to ask the person first.
   *  With `outdated(string)`, passwords that were encrypted the old way are encrypted again after reading them. */
  constructor(file, secret) {
    this.file = file;
    this.secret = secret;
    this.passwords = new Map(); // camera id -> password, in memory only
    this.locked = new Set(); // cameras whose saved password is still being read
    this.sealing = Promise.resolve(); // finished when every new password has been encrypted and saved
    this.data = { version: 1, halls: [{ id: id(), name: 'Hall 1' }], cams: [] };
    this.problem = null;
    if (fs.existsSync(file)) {
      try {
        this.data = this.clean(JSON.parse(fs.readFileSync(file, 'utf8')), true);
      } catch {
        // Keep the unreadable file so nothing is lost.
        const kept = `${file}.unreadable-${Date.now()}`;
        fs.renameSync(file, kept);
        this.problem = `The camera list could not be read, so a new one was started. The old file is kept at ${kept}`;
      }
    }
  }

  clean(raw, keepLogins) {
    if (!raw || !Array.isArray(raw.halls) || !Array.isArray(raw.cams)) throw new Error('Not a camera list');
    const halls = raw.halls.map((h) => ({ id: text(h.id) || id(), name: text(h.name) || 'Hall' }));
    if (!halls.length) halls.push({ id: id(), name: 'Hall 1' });
    const cams = raw.cams.filter((c) => parseAddress(c.address)).map((c) => ({
      id: text(c.id) || id(), name: text(c.name) || 'Camera', address: text(c.address), model: text(c.model),
      hall: halls.some((h) => h.id === c.hall) ? c.hall : halls[0].id,
      ...(keepLogins && c.username ? { username: text(c.username, 64), passwordEnc: c.passwordEnc || null } : {})
    }));
    return { version: 1, halls, cams };
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  /** What the screen may see: never a password. */
  view() {
    return {
      halls: this.data.halls,
      cams: this.data.cams.map(({ passwordEnc, ...c }) => ({ ...c, username: c.username || '', hasPassword: Boolean(passwordEnc || this.passwords.get(c.id)) }))
    };
  }

  login(camId) {
    const c = this.data.cams.find((x) => x.id === camId);
    const password = this.passwords.get(camId);
    return !c?.username || password === undefined ? null : { username: c.username, password };
  }

  /** Reads the saved passwords. Until then, and if that is refused, `login` has none for those cameras. */
  async unlock() {
    const cams = this.data.cams.filter((c) => c.username && c.passwordEnc && !this.passwords.has(c.id));
    for (const c of cams) this.locked.add(c.id);
    await Promise.all(cams.map(async (c) => {
      const enc = c.passwordEnc;
      const password = await this.secret.decrypt(enc).catch(() => undefined);
      this.locked.delete(c.id);
      // Not when the login was changed, or the whole list was replaced, in the meantime.
      if (password === undefined || this.data.cams.find((x) => x.id === c.id)?.passwordEnc !== enc || this.passwords.has(c.id)) return;
      this.passwords.set(c.id, password);
      if (this.secret.outdated?.(enc)) await (this.sealing = Promise.all([this.sealing, this.seal(c, password)]));
    }));
  }

  async seal(cam, password) {
    const enc = await this.secret.encrypt(password).catch(() => null);
    // Not when the login was changed or removed in the meantime. Without encryption it stays in memory only.
    if (!enc || this.passwords.get(cam.id) !== password || !this.data.cams.includes(cam)) return;
    cam.passwordEnc = enc;
    this.save();
  }

  saveCamera(input) {
    const name = text(input.name);
    const parsed = parseAddress(input.address);
    if (!name) throw new Error('Enter a camera name.');
    if (!parsed) throw new Error('Enter an IP address like 192.168.1.50.');
    const address = parsed.port === 80 ? parsed.host : `${parsed.host}:${parsed.port}`;
    if (this.data.cams.some((c) => c.id !== input.id && c.address === address)) throw new Error('That camera is already in the list.');
    if (!this.data.halls.some((h) => h.id === input.hall)) throw new Error('Choose a hall.');
    let cam = this.data.cams.find((c) => c.id === input.id);
    if (!cam) this.data.cams.push(cam = { id: id() });
    // A login belongs to one camera, so it is not carried over to a different address.
    const moved = cam.address && cam.address !== address && !input.password;
    Object.assign(cam, { name, address, hall: input.hall, model: text(input.model) || cam.model || '' });
    const username = text(input.username, 64);
    if (!username || moved) {
      delete cam.passwordEnc;
      this.passwords.delete(cam.id);
    }
    if (username) cam.username = username; else delete cam.username;
    if (username && input.password) {
      delete cam.passwordEnc;
      this.locked.delete(cam.id);
      this.passwords.set(cam.id, String(input.password));
      this.sealing = Promise.all([this.sealing, this.seal(cam, String(input.password))]);
    }
    this.save();
    return cam.id;
  }

  removeCamera(camId) {
    this.data.cams = this.data.cams.filter((c) => c.id !== camId);
    this.passwords.delete(camId);
    this.save();
  }

  setModel(camId, model) {
    const c = this.data.cams.find((x) => x.id === camId);
    if (c && model && c.model !== model) { c.model = text(model); this.save(); return true; }
    return false;
  }

  moveCamera(camId, dir) {
    const cams = this.data.cams;
    const i = cams.findIndex((c) => c.id === camId);
    if (i < 0) return;
    let j = i + Math.sign(dir);
    while (cams[j] && cams[j].hall !== cams[i].hall) j += Math.sign(dir);
    if (!cams[j]) return;
    [cams[i], cams[j]] = [cams[j], cams[i]];
    this.save();
  }

  saveHall({ id: hallId, name }) {
    const clean = text(name);
    if (!clean) throw new Error('Enter a hall name.');
    if (this.data.halls.some((h) => h.id !== hallId && h.name.toLowerCase() === clean.toLowerCase())) throw new Error('There is already a hall with that name.');
    let hall = this.data.halls.find((h) => h.id === hallId);
    if (!hall) this.data.halls.push(hall = { id: id() });
    hall.name = clean;
    this.save();
    return hall.id;
  }

  removeHall(hallId) {
    if (this.data.cams.some((c) => c.hall === hallId)) throw new Error('Move or remove the cameras in this hall first.');
    if (this.data.halls.length === 1) throw new Error('Keep at least one hall.');
    this.data.halls = this.data.halls.filter((h) => h.id !== hallId);
    this.save();
  }

  /** For copying the list to another computer. Logins are left out on purpose. */
  exportText() {
    return JSON.stringify({ version: 1, halls: this.data.halls, cams: this.data.cams.map(({ id: i, name, address, hall, model }) => ({ id: i, name, address, hall, model })) }, null, 2);
  }

  /** The halls and cameras in a saved list. */
  readText(raw) {
    try { return this.clean(JSON.parse(raw), false); } catch { throw new Error('That file is not a PTZ Dashboard backup or camera list.'); }
  }

  importText(raw) {
    const next = this.readText(raw);
    // Keep logins already entered here for cameras that are also in the new list.
    for (const c of next.cams) {
      const old = this.data.cams.find((o) => o.address === c.address);
      if (old?.username) Object.assign(c, { id: old.id, username: old.username, passwordEnc: old.passwordEnc || null });
    }
    this.replace(next);
  }

  /** The list as it was is kept beside the new one. */
  replace(next) {
    if (fs.existsSync(this.file)) fs.copyFileSync(this.file, `${this.file}.before-import`);
    this.data = next;
    this.save();
  }

  /** The whole list with readable passwords, only for a locked backup. `without` has the names of cameras whose saved login could not be read here. */
  backup() {
    if (this.locked.size) throw new Error('The saved logins are still being read. Try again in a moment.');
    const cams = this.data.cams.map(({ passwordEnc, ...c }) => (this.login(c.id) ? { ...c, password: this.passwords.get(c.id) } : c));
    return { data: { version: 1, halls: this.data.halls, cams }, without: cams.filter((c) => c.username && c.password === undefined).map((c) => c.name) };
  }

  restore(raw) {
    const next = this.clean(raw, true);
    const passwords = new Map(raw.cams.filter((c) => c.username && typeof c.password === 'string').map((c) => [c.id, c.password]));
    for (const c of next.cams) if (c.username) c.passwordEnc = null; // encrypted again below, with the key of this computer
    this.replace(next);
    this.locked.clear();
    this.passwords = passwords;
    this.sealing = Promise.all([this.sealing, ...next.cams.filter((c) => passwords.has(c.id)).map((c) => this.seal(c, passwords.get(c.id)))]);
  }
}

module.exports = { Store };
