'use strict';
// macOS remembers the "Local Network" permission by an ID inside each program file. Every app made with
// the same Electron version has the same ID, so the permission was saved for "Electron" and this app stayed blocked.
// This gives the app its own ID. It stays the same in later versions, so the permission is kept.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const LC_UUID = 0x1b;

/** Replaces the ID in a 64-bit Mach-O program and returns the old one. */
function setId(file, seed) {
  if (file.readUInt32LE(0) !== 0xfeedfacf) throw new Error('Not a 64-bit Mac program.');
  let at = 32;
  for (let i = file.readUInt32LE(16); i > 0; i--) {
    if (file.readUInt32LE(at) === LC_UUID) {
      const old = file.toString('hex', at + 8, at + 24);
      const id = createHash('sha256').update(seed).digest().subarray(0, 16);
      id[6] = (id[6] & 0x0f) | 0x50;
      id[8] = (id[8] & 0x3f) | 0x80;
      id.copy(file, at + 8);
      return old;
    }
    at += file.readUInt32LE(at + 4);
  }
  throw new Error('No ID found in the program.');
}

async function afterPack({ electronPlatformName, appOutDir, packager }) {
  if (electronPlatformName !== 'darwin') return;
  const contents = path.join(appOutDir, `${packager.appInfo.productFilename}.app`, 'Contents');
  const frameworks = path.join(contents, 'Frameworks');
  const apps = [contents, ...fs.readdirSync(frameworks).filter((n) => n.endsWith('.app')).map((n) => path.join(frameworks, n, 'Contents'))];
  for (const dir of apps) for (const name of fs.readdirSync(path.join(dir, 'MacOS'))) {
    const program = path.join(dir, 'MacOS', name);
    const file = fs.readFileSync(program);
    setId(file, `${packager.appInfo.id}/${name}/${file.readUInt32LE(4)}`);
    fs.writeFileSync(program, file);
  }
}

module.exports = afterPack;
module.exports.setId = setId;
