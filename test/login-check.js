'use strict';
// Checks that a camera login is still there after opening the app again.
// Usage: node test/login-check.js [folder for screenshots] [path to a built app]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fakeCamera } = require('./fake-camera');
const { openApp, until, wait } = require('./open-app');

(async () => {
  const login = { username: 'operator', password: 'test-only' };
  const cam = await fakeCamera({ model: 'CR-N100', login });
  const first = await openApp();
  const live = (page) => until('live picture', async () => (await page.locator('.tile img').count()) === 1 && page.locator('.tile img').evaluate((i) => i.naturalWidth === 1280));
  await first.step('save a camera login', async () => {
    const { button, dialog, nav, page } = first;
    await button('Add camera', nav).click();
    for (const [label, text] of [['Camera name', 'Balcony'], ['IP address', cam.address], ['Camera user name', login.username], ['Password', login.password]]) await dialog.getByLabel(label, { exact: true }).fill(text);
    await button('Add camera', dialog).click(); await live(page);
    await until('saved', () => /"passwordEnc": "\w/.test(fs.readFileSync(path.join(first.profile, 'cameras.json'), 'utf8')));
    assert.ok(!fs.readFileSync(path.join(first.profile, 'cameras.json'), 'utf8').includes(login.password));
  });
  const bounds = (a) => a.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
  const left = { x: 60, y: 50, width: 860, height: 600 };
  await first.app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows()[0].setBounds(b), left); await wait(300);
  const small = await bounds(first.app);
  await first.app.close();
  await until('closed', () => cam.streams.size === 0);

  const { app, page, step, shot, button, dialog, nav, menu, setFile, finish } = await openApp(first.profile);
  await step('the window opens where it was left, and just as large', async () => { assert.deepEqual([small.width, small.height], [left.width, left.height]); assert.deepEqual(await bounds(app), small); });
  await step('after opening the app again, the camera works without asking for the login', async () => {
    const asked = page.getByText('This camera needs a login').waitFor({ timeout: 4000 }).then(() => true, () => false);
    await live(page);
    await button('With controls').click(); await button('Murli').click(); await until('command accepted', () => cam.log.at(-1) === 'p=1');
    assert.equal(await asked, false);
  });
  await step('while a Mac asks for its password, the screen says so and keeps working', async () => {
    const say = (on) => app.evaluate(({ BrowserWindow }, v) => BrowserWindow.getAllWindows()[0].webContents.send('unlocking', v), on);
    await say(true); await page.getByText('macOS is asking for this Mac’s password, for the last time.').waitFor(); await wait(300); await shot('mac-question');
    await button('Full Stage').click(); await until('command accepted', () => cam.log.at(-1) === 'p=2');
    await say(false); await until('gone', async () => (await page.locator('.notice').count()) === 0);
  });
  // ---- The same list on another computer ----
  const file = path.join(first.profile, 'backup.json'), list = path.join(first.profile, 'list.json'), other = path.join(first.profile, 'other.json');
  const pass = 'test-backup-pass';
  const fill = async (d, ...texts) => { for (const [i, t] of texts.entries()) await d.locator('input').nth(i).fill(t); };
  await step('a backup is saved with a password', async () => {
    await button('Swap presets and movement').click(); await button('Edit list', nav).click(); await shot('edit-list'); await button('Back up', nav).click(); await dialog.waitFor(); await shot('backup');
    const save = button('Save backup', dialog); await setFile(file);
    await fill(dialog, 'short', 'short'); await save.click(); await dialog.getByText('Use at least 8 characters.').waitFor();
    await fill(dialog, pass, 'another-pass'); await save.click(); await dialog.getByText('The two passwords are not the same.').waitFor(); assert.ok(!fs.existsSync(file));
    await fill(dialog, pass, pass); await setFile(null); await save.click(); await wait(1200); assert.ok(await dialog.isVisible(), 'Cancel in the file window goes back to this one'); assert.equal(await save.isDisabled(), false);
    await setFile(path.join(first.profile, 'no such folder', 'x.json')); await save.click(); await dialog.getByText(/could not be saved there/).waitFor();
    await setFile(file); await save.click(); await page.getByText('Backup saved, with 1 camera.').waitFor(); assert.equal(await dialog.count(), 0);
    assert.ok(!/test-only|operator|Balcony/.test(fs.readFileSync(file, 'utf8')), 'nothing can be read in the file');
    await setFile(list); await menu('Save camera list without logins…'); await until('list', () => fs.existsSync(list)); assert.ok(!/test-only|operator/.test(fs.readFileSync(list, 'utf8')));
  });
  const second = await openApp();
  await step('on another computer, the backup brings the cameras with their logins and the setup', async () => {
    const { page: p, dialog: d, button: b, setFile: choose } = second;
    fs.writeFileSync(other, '{"x":1}'); await choose(other); await b('Restore a backup').click(); await p.getByText('That file is not a PTZ Dashboard backup or camera list.').waitFor(); assert.equal(await d.count(), 0);
    await second.shot('first-screen'); await choose(null); await b('Restore a backup').click(); await wait(200); assert.equal(await d.count(), 0);
    await choose(file); await b('Restore a backup').click(); await d.waitFor(); assert.ok(await d.locator('input').evaluate((e) => e === document.activeElement), 'typing can start at once');
    await fill(d, 'wrong-password'); await b('Restore', d).click(); await d.getByText('That password does not open this backup.').waitFor(); await second.shot('restore-wrong');
    await fill(d, pass); await p.keyboard.press('Enter'); await p.getByText('1 camera restored.').waitFor();
    await p.locator('.shot img, .tile img').first().waitFor(); await until('live picture', () => p.locator('.shot img, .tile img').first().evaluate((i) => i.naturalWidth === 1280)); assert.equal(await p.getByText('This camera needs a login').count(), 0);
    const x = async (name) => (await p.getByRole('region', { name, exact: true }).boundingBox()).x; await until('controls', async () => (await b('Murli').count()) === 1); assert.ok(await x('Movement') < await x('Presets'), 'the setup came along too'); await second.shot('restored');
    const n = cam.log.length; await b('Center').click(); await until('command accepted', () => cam.log.slice(n).includes('p=3'));
    await until('saved', () => /"passwordEnc": "\w/.test(fs.readFileSync(path.join(second.profile, 'cameras.json'), 'utf8')));
  });
  await step('restoring over a list says what it replaces, and a plain list keeps the logins that are here', async () => {
    const { page: p, dialog: d, button: b, setFile: choose, menu: click } = second;
    await choose(list); await click('Restore a backup or camera list…'); await d.getByText('This replaces the halls and cameras on this computer (1 camera).').waitFor(); await d.getByText('This file has no camera logins.').waitFor(); assert.equal(await d.locator('input').count(), 0); await second.shot('restore-list');
    await b('Replace and restore', d).click(); await p.getByText('1 camera restored.').waitFor(); await wait(500); assert.equal(await p.getByText('This camera needs a login').count(), 0);
    await click('Back up…'); await b('Save backup', d).waitFor(); await b('Cancel', d).click();
  });
  await second.app.close(); fs.rmSync(second.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  await cam.stop();
  await finish();
})().catch((e) => { console.error(e); process.exit(1); });
