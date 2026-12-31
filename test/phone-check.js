'use strict';
// Controls practice cameras from the phone page, with a finger, and checks the "Phone control" window of the app.
// Usage: node test/phone-check.js [folder for screenshots] [path to a built app] [part]
// Parts: "controls" or "link". They can run at the same time. Without one, both run.
const assert = require('node:assert/strict');
const qrcode = require('qrcode-generator');
const { fakeCamera } = require('./fake-camera');
const { openApp, until, wait } = require('./open-app');
const { browser, phoneLink, openPhone } = require('./open-phone');

const PART = process.argv[4];
const CONTROLS = PART !== 'link', LINK = PART !== 'controls';

(async () => {
  const login = { username: 'operator-name', password: 'secret-pass' };
  const cams = await Promise.all([{}, {}, { model: 'CR-N100', login }, {}].map((o) => fakeCamera(o)));
  const [one, two, locked, other] = cams;
  const opened = await openApp();
  let { app, page, button, dialog } = opened;
  const { step, shot, finish } = opened;
  const b = await browser();
  const errors = [];
  const hall1 = await page.evaluate(async () => (await window.ptz.call('start')).value.config.halls[0].id);
  const hall2 = await page.evaluate(async () => (await window.ptz.call('hall:save', { name: 'Small hall' })).value);
  for (const [i, [name, hall]] of [['Stage', hall1], ['Podium', hall1], ['Audience', hall1], ['Door', hall2]].entries()) await page.evaluate((c) => window.ptz.call('camera:save', c), { name, hall, address: cams[i].address, ...(i === 2 ? login : {}) });
  let link, phone;
  const toHall = async (name) => { await phone.page.locator('.hall').tap(); await phone.page.getByRole('dialog').getByRole('button', { name: new RegExp(name) }).tap(); };
  const moving = (cam) => Object.values(cam.motion).some(Boolean);

  await step('it is off at the start, and nothing answers', async () => {
    await button('Phone control').click();
    await dialog.waitFor();
    assert.equal(await dialog.getByRole('switch').isChecked(), false);
    assert.equal(await dialog.locator('.code').count(), 0);
    await shot('phone-window-off');
  });
  await step('switched on, the code holds the link', async () => {
    link = await phoneLink({ app, button, dialog });
    assert.match(link, /^http:\/\/127\.0\.0\.1:82\d\d\/\?k=[\w-]{20}$/);
    const code = qrcode(0, 'M'); code.addData(link); code.make();
    const squares = (await dialog.locator('.code path').getAttribute('d')).split('z').filter(Boolean);
    let dark = 0;
    for (let y = 0; y < code.getModuleCount(); y++) for (let x = 0; x < code.getModuleCount(); x++) if (code.isDark(y, x)) { assert.equal(squares[dark], `M${x} ${y}h1v1h-1`); dark++; }
    assert.equal(squares.length, dark);
    await dialog.getByText('No phone connected').waitFor();
    await shot('phone-window');
  });
  await step('the page shows the hall with live pictures, and the window counts the phone', async () => {
    phone = await openPhone(b, link, [390, 664], { errors });
    await phone.page.getByText('Stage, zoom').waitFor();
    await until('three pictures', async () => (await phone.page.locator('.strip canvas').count()) === 3);
    await until('no picture is waited for', async () => (await phone.page.locator('.message').count()) === 0);
    assert.deepEqual(await phone.page.locator('.strip b').allInnerTexts(), ['Stage', 'Podium', 'Audience']);
    const first = await phone.page.locator('.big canvas').evaluate((c) => c.toDataURL());
    await until('the picture moves', async () => (await phone.page.locator('.big canvas').evaluate((c) => c.toDataURL())) !== first);
    await dialog.getByText('1 connected now').waitFor();
    await button('Done', dialog).click();
  });
  if (LINK) await step('the phone is never told an address or a login', async () => {
    const { origin, searchParams } = new URL(link);
    const stop = new AbortController();
    const r = await fetch(`${origin}/events?k=${searchParams.get('k')}&id=look`, { signal: stop.signal });
    let text = '';
    const end = Date.now() + 2500; // a few updates too
    for await (const part of r.body) { text += Buffer.from(part); if (Date.now() > end) break; }
    stop.abort();
    assert.match(text, /event: start/); assert.match(text, /Audience/);
    for (const secret of [...Object.values(login), ...cams.flatMap((c) => [c.address, c.address.split(':')[1]]), 'password', 'address', 'username', 'hasPassword']) assert.ok(!text.includes(secret), `it was told ${secret}`);
  });
  if (CONTROLS) await step('an arrow moves the camera for as long as the finger is on it', async () => {
    await until('an update', async () => !(await phone.button('Move left').isDisabled()));
    const lift = await phone.press(phone.button('Move left'));
    await until('it moves', () => one.motion.pan < 0);
    assert.equal(one.motion.pan, -600, 'at the speed of Medium');
    await wait(1900); // longer than the app waits for a sign of life
    assert.ok(one.motion.pan < 0, 'still moving');
    await lift();
    await until('it stops', () => !moving(one));
    assert.ok(cams.slice(1).every((c) => !c.log.some((l) => l.includes('pan'))), 'no other camera moved');
  });
  if (CONTROLS) await step('the four speeds, home and zoom', async () => {
    for (const [name, pan] of [['Slow', 300], ['Fast', 2000], ['Very fast', 5000]]) {
      await phone.button(name).tap();
      const lift = await phone.press(phone.button('Move right'));
      await until(name, () => one.motion.pan === pan);
      await lift();
      await until('it stops', () => !moving(one));
    }
    const lift = await phone.press(phone.button('Zoom in'));
    await until('it zooms', () => one.motion.zoom > 0);
    await lift();
    await until('it stops', () => !moving(one));
    await phone.button('Medium').tap();
    await phone.button('Home position').tap();
    await until('home', () => one.info['c.1.pan'] === '0' && one.info['c.1.tilt'] === '0');
  });
  if (LINK) await step('a phone that disappears while it moves a camera: the camera stops', async () => {
    const lost = await openPhone(b, link, [390, 664]);
    await lost.page.getByRole('button', { name: 'Podium' }).tap();
    await until('the other camera is picked', async () => (await lost.page.locator('.badge').innerText()).startsWith('Podium'));
    await lost.press(lost.button('Move up'));
    await until('it moves', () => two.motion.tilt > 0);
    await lost.context.setOffline(true);
    const began = Date.now();
    await until('it stops by itself', () => !moving(two));
    assert.ok(Date.now() - began < 2500);
    await lost.context.close();
  });
  if (LINK) await step('the window of the app does not stop what a phone holds', async () => {
    const lift = await phone.press(phone.button('Move left'));
    await until('it moves', () => one.motion.pan < 0);
    await page.evaluate(() => window.ptz.call('stop-all'));
    await wait(400);
    assert.ok(one.motion.pan < 0);
    await lift();
    await until('it stops', () => !moving(one));
  });
  if (CONTROLS) await step('presets: a tap goes there, holding a finger on one saves in it', async () => {
    await phone.tab('Presets');
    await phone.button('Center').tap();
    await until('it goes there', () => one.log.at(-1) === 'p=3');
    await phone.page.locator('.presets .on', { hasText: 'Center' }).waitFor();
    const sent = one.log.length;
    const lift = await phone.press(phone.button('Left'));
    const sheet = phone.page.getByRole('dialog');
    await sheet.waitFor();
    await lift();
    await wait(300);
    assert.equal(await sheet.count(), 1, 'stays open when the finger is lifted');
    assert.equal(one.log.length, sent, 'the camera did not go there');
    assert.equal(await sheet.getByLabel('Save to').inputValue(), '4');
    await sheet.getByLabel('Preset name').fill('Left chair');
    await phone.page.screenshot({ path: `${process.argv[2] || require('node:os').tmpdir()}/phone-save.png` });
    await phone.button('Save', sheet).tap();
    await phone.page.getByText('Saved: Left chair').waitFor();
    assert.equal(one.info['p.4.name.utf8'], 'Left chair');
    await phone.button('Left chair').waitFor();
    await phone.button('Save this position').tap();
    await sheet.getByLabel('Preset name').fill('New one');
    await phone.button('Save', sheet).tap();
    await phone.button('New one').waitFor();
    assert.equal(one.info['p.10.content'], 'enabled');
  });
  if (CONTROLS) await step('settings: every one can be changed', async () => {
    await phone.tab('Settings');
    const cell = (name) => phone.page.locator('.cells button', { hasText: name });
    const panel = (name) => phone.page.getByRole('region', { name, exact: true });
    await cell('Iris').tap();
    await phone.button('Manual', panel('Iris')).tap();
    await until('manual', () => one.info['c.1.me.diaphragm.mode'] === 'manual');
    await until('the slider can be used', async () => !(await phone.button('Iris up').isDisabled()));
    await phone.button('Iris up').tap();
    await until('one step', () => one.info['c.1.me.diaphragm'] === '280');
    assert.equal(await cell('Iris').locator('b').innerText(), 'f/2.8');
    await cell('Shutter').tap();
    await phone.button('Clear scan').tap();
    await until('clear scan', () => one.info['c.1.me.shutter.mode'] === 'clearscan');
    await cell('White balance').tap();
    await phone.button('Tungsten').tap();
    await until('tungsten', () => one.info['c.1.wb'] === 'tungsten');
    await cell('Black level').tap();
    await phone.button('Black level up').tap();
    await until('black level', () => one.info['c.1.blacklevel'] === '5');
    await cell('Focus').tap();
    await phone.button('Manual', panel('Focus')).tap();
    await until('manual focus', () => one.info['c.1.focus'] === 'manual');
    await until('Near can be used', async () => !(await phone.button('Focus nearer').isDisabled()));
    const lift = await phone.press(phone.button('Focus nearer'));
    await until('it focuses', () => one.motion.focus === 1);
    await lift();
    await until('it stops', () => !moving(one));
  });
  if (CONTROLS) await step('all pictures: presets beside each, and a tap on a picture controls that camera', async () => {
    await phone.button('All pictures').tap();
    await until('three pictures', async () => (await phone.page.locator('.every canvas').count()) === 3 && !(await phone.page.locator('.message').count()));
    if (process.argv[2]) await phone.page.screenshot({ path: `${process.argv[2]}/phone-all.png` });
    await phone.button('Full Stage', phone.page.getByRole('region', { name: 'Podium' })).tap();
    await until('it goes there', () => two.log.at(-1) === 'p=2');
    await phone.button('Control Audience').tap();
    await phone.page.getByText('Audience, zoom').waitFor();
    await phone.tab('Movement');
    await phone.button('Home position').tap();
    await until('the camera with a login obeys', () => locked.log.at(-1) === 'pan=0&tilt=0');
  });
  if (CONTROLS) await step('another hall, and all cameras', async () => {
    await toHall('Small hall');
    await phone.page.getByText('Door, zoom').waitFor();
    assert.equal(await phone.page.locator('.strip').count(), 0, 'one camera needs no small pictures');
    await toHall('All cameras');
    await until('four small pictures', async () => (await phone.page.locator('.strip canvas').count()) === 4);
    await phone.page.reload();
    await until('the choice is kept', async () => (await phone.page.locator('.strip canvas').count()) === 4);
  });
  if (LINK) await step('a camera is opened once for phones, and let go when they leave', async () => {
    const inWindow = await page.locator('.tile img').count(); // the app's own picture of each camera
    assert.ok(inWindow >= 3);
    const more = await openPhone(b, link, [390, 664]);
    await until('its pictures', async () => (await more.page.locator('.strip canvas').count()) >= 1);
    await wait(800);
    assert.equal(one.streams.size, 2, 'one for the window, one for all phones');
    await more.context.close();
    await toHall('Small hall');
    await until('the first hall is let go', () => one.streams.size === 1 && two.streams.size === 1, 12000);
    assert.ok(other.streams.size >= 1);
  });
  if (LINK) await step('a camera that is switched off, and an old code', async () => {
    await toHall('Hall 1');
    await phone.page.getByRole('button', { name: 'Podium' }).tap();
    await phone.page.getByText('Podium, zoom').waitFor();
    await two.stop();
    await phone.page.getByText('Camera not answering').waitFor({ timeout: 15000 });
    await phone.button('Try again').waitFor();
    await button('Phone control').click();
    await button('New code', dialog).click();
    await button('Shut out everyone?', dialog).click();
    await phone.page.getByText('This code does not work any more').waitFor();
    const old = link;
    await until('another link', async () => { await button('Copy link', dialog).click(); await wait(100); link = await app.evaluate(() => globalThis.copied); return link !== old; });
    assert.equal(new URL(link).port, new URL(old).port);
  });
  if (LINK) await step('switched off, the phone says so, and it comes back by itself', async () => {
    await phone.page.goto(link);
    await phone.page.locator('.big').waitFor();
    await dialog.getByRole('switch').click();
    await phone.page.getByText('No connection to PTZ Dashboard').waitFor();
    assert.equal(await phone.button('Move left').isDisabled().catch(() => true), true);
    await dialog.getByRole('switch').click();
    await until('it is back', async () => (await phone.page.getByText('No connection to PTZ Dashboard').count()) === 0);
    await phone.page.getByRole('button', { name: 'Stage' }).tap();
    await until('controls work', async () => !(await phone.button('Move left').isDisabled()));
    await button('Done', dialog).click();
  });
  if (LINK) await step('after closing and opening the app, the same link works', async () => {
    await page.evaluate(() => window.ptz.call('update:auto', false)); // kept in the same file
    await app.close();
    await phone.page.getByText('No connection to PTZ Dashboard').waitFor();
    const again = await openApp(opened.profile);
    opened.app = app = again.app;
    await until('the phone is back', async () => (await phone.page.getByText('No connection to PTZ Dashboard').count()) === 0, 15000);
    await phone.page.getByText('Stage, zoom').waitFor();
    assert.equal(await again.page.evaluate(async () => (await window.ptz.call('start')).value.update.auto), false);
    await again.app.close();
  });
  await step('nothing went wrong on the phone page', () => assert.deepEqual(errors, []));
  await b.close();
  await Promise.all(cams.filter((c) => c !== two).map((c) => c.stop()));
  await finish();
})().catch((e) => { console.error(e); process.exit(1); });
