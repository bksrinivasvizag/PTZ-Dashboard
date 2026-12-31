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

  const { app, page, step, shot, button, finish } = await openApp(first.profile);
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
  await cam.stop();
  await finish();
})().catch((e) => { console.error(e); process.exit(1); });
