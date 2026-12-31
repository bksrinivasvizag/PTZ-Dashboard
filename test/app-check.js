'use strict';
// Opens the real app with an empty, temporary profile and uses it against simulated cameras.
// Usage: node test/app-check.js [folder for screenshots] [path to a built app]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fakeCamera } = require('./fake-camera');
const { openApp, until, wait, box } = require('./open-app');

const shots = process.argv[2];

(async () => {
  const login = { username: 'operator', password: 'test-only' };
  const cams = await Promise.all([{}, {}, { model: 'CR-N100' }, { model: 'CR-N100', login }].map((o) => fakeCamera(o)));
  const [one, two, , locked] = cams;
  for (let n = 11; n <= 20; n++) one.info[`p.${n}.content`] = 'enabled'; // a long preset list must still fit the window
  const { app, page, profile, step, shot, button, dialog, nav, setDiscover, menu, setUpdate, findUpdate, finish } = await openApp();
  const panel = (name) => page.getByRole('region', { name, exact: true });
  const last = () => one.log.at(-1);
  const openCam = (name) => nav.getByRole('button', { name: new RegExp(`^${name}`) }).click();

  await step('first start shows how to add a camera', () => page.getByText('Add your first camera').waitFor());
  await step('add cameras by address', async () => {
    for (const [i, c] of cams.slice(0, 3).entries()) {
      await nav.getByRole('button', { name: 'Add camera' }).click();
      await dialog.getByLabel('Camera name').fill(`Camera ${i + 1}`);
      await dialog.getByLabel('IP address').fill(c.address);
      await button('Add camera', dialog).click();
      await dialog.waitFor({ state: 'detached' });
    }
    await until('three pictures', async () => (await page.locator('.tile img').count()) === 3);
  });
  await step('wrong and repeated addresses are refused', async () => {
    await nav.getByRole('button', { name: 'Add camera' }).click();
    await dialog.getByLabel('Camera name').fill('Bad');
    await dialog.getByLabel('IP address').fill('999.1.1.1');
    await button('Add camera', dialog).click();
    await dialog.getByText('IP address').nth(1).waitFor();
    await dialog.getByLabel('IP address').fill(one.address);
    await button('Add camera', dialog).click();
    await dialog.getByText('already in the list').waitFor();
    await button('Cancel', dialog).click();
  });
  await step('live pictures arrive', () => until('picture size', () => page.locator('.tile img').first().evaluate((i) => i.naturalWidth === 1280)));
  await step('typing letter by letter stays in the same box', async () => {
    await page.getByRole('navigation').getByRole('button', { name: 'Add camera' }).click();
    await dialog.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.closest('label')?.textContent), 'Camera name', 'the first box is ready for typing');
    await button('New hall', dialog).click();
    const boxes = { 'Camera name': 'Stage left', 'IP address': '192.168.1.99', 'New hall name': 'Hall 9', 'Camera user name': 'operator', Password: 'test-pass' };
    for (const [label, text] of Object.entries(boxes)) { await dialog.getByLabel(label, { exact: true }).click(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type(text, { delay: 30 }); }
    await wait(1500); // camera status keeps arriving while the dialog is open
    await page.keyboard.type('9');
    const got = {}; for (const label of Object.keys(boxes)) got[label] = await dialog.getByLabel(label, { exact: true }).inputValue();
    assert.deepEqual(got, { ...boxes, Password: 'test-pass9' });
    await button('Cancel', dialog).click();
  });
  await step('the search keeps looking until a camera answers', async () => {
    await until('the scan at the start', async () => (await nav.locator('.scan').innerText()).includes('Last scan'), 12000);
    await setDiscover([[], [], [{ address: '10.0.0.5', model: 'CR-N100', name: '' }]]);
    await page.getByRole('navigation').getByRole('button', { name: 'Add camera' }).click();
    await dialog.getByText('Still looking').waitFor();
    await dialog.getByRole('button', { name: /10\.0\.0\.5/ }).click();
    assert.equal(await dialog.getByLabel('IP address').inputValue(), '10.0.0.5');
    await button('Cancel', dialog).click();
  });
  await step('a new hall with a camera that needs a login', async () => {
    await nav.getByRole('button', { name: 'Add camera' }).click();
    await dialog.getByLabel('Camera name').fill('Balcony');
    await dialog.getByLabel('IP address').fill(locked.address);
    await button('New hall', dialog).click();
    await button('Add camera', dialog).click();
    await button('Enter login').click();
    await dialog.getByLabel('Camera user name').fill(login.username);
    await dialog.getByLabel('Password').fill(login.password);
    await button('Save', dialog).click();
    await until('picture after login', async () => (await page.locator('.tile img').count()) === 1 && page.locator('.tile img').evaluate((i) => i.naturalWidth === 1280));
    assert.ok(!fs.readFileSync(path.join(profile, 'cameras.json'), 'utf8').includes(login.password), 'the password is readable in the file');
  });
  await step('Canon page opens with the saved login', async () => {
    await openCam('Balcony'); await button('All settings').click();
    await until('page', () => app.evaluate(({ webContents }, u) => webContents.getAllWebContents().some((w) => w.getURL() === u && w.getTitle() === 'Setting Page'), `http://${locked.address}/pages/`));
    await button('Controls').click();
  });
  await step('all cameras view', async () => { await button('All cameras').click(); await until('four pictures', async () => (await page.locator('.tile img').count()) === 4); await wait(400); await shot('all'); });
  await step('hall view', async () => { await nav.getByRole('button', { name: /^Hall 1/ }).click(); await wait(500); await shot('hall'); });
  await step('preset from the hall view', async () => { await button('Murli', page.getByRole('region', { name: 'Camera 2' })).click(); await until('preset', () => two.log.at(-1) === 'p=1'); });
  await step('right-click on a preset in the hall view offers to save there', async () => {
    const before = two.log.length;
    await button('Center', page.getByRole('region', { name: 'Camera 2' })).click({ button: 'right' }); await dialog.waitFor();
    assert.deepEqual([await dialog.getByLabel('Save to').inputValue(), await dialog.getByLabel('Preset name').inputValue()], ['3', 'Center']);
    await button('Cancel', dialog).click(); await wait(200);
    assert.equal(two.log.length, before, 'a right-click must not move the camera');
  });

  const shots3 = page.locator('.shot');
  const controls = page.locator('.controls');
  const inControl = (name) => page.getByRole('region', { name: `Controls for ${name}`, exact: true }).waitFor();
  /** Opens the options of one setting from the line under the pictures. */
  const setting = async (name) => { const b = page.locator('.bar').getByRole('button', { name: new RegExp(`^${name}:`) }); if (await b.getAttribute('aria-expanded') !== 'true') await b.click(); await panel(name).waitFor(); return panel(name); };
  const settingLine = () => page.locator('.bar button').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')).join(', '));
  const speeds = (name) => page.getByRole('group', { name, exact: true });
  const drag = async (what, dx, dy, at) => { const b = await page.locator(what).boundingBox(); const x = b.x + (at?.x ?? b.width / 2), y = b.y + (at?.y ?? b.height / 2); await page.mouse.move(x, y); await page.mouse.down(); for (let i = 1; i <= 8; i++) await page.mouse.move(x + dx * i / 8, y + dy * i / 8); await page.mouse.up(); await wait(150); };
  await step('with controls: a click changes the controls and every picture stays', async () => {
    await button('With controls').click();
    await inControl('Camera 1');
    await until('three live pictures', () => cams.slice(0, 3).every((c) => c.streams.size === 1));
    await button('Control Camera 2').click(); await inControl('Camera 2');
    const before = one.log.length;
    await button('Full Stage', controls).click(); await until('preset on camera 2', () => two.log.at(-1) === 'p=2');
    await button('Daylight', await setting('White balance')).click(); await until('white balance on camera 2', () => two.info['c.1.wb'] === 'daylight');
    await until('the line shows it', async () => (await settingLine()).includes('White balance: Daylight')); await button('Close White balance').click(); await panel('Presets').waitFor();
    assert.equal(one.log.length, before, 'camera 1 must get nothing');
    assert.ok(cams.slice(0, 3).every((c) => c.streams.size === 1), 'a picture was closed');
    await wait(300); await shot('with-controls');
    const m = await page.evaluate(() => ({ hidden: (() => { const c = document.querySelector('.controls'); return c.scrollHeight - c.clientHeight; })(), spill: [...document.querySelectorAll('main button, .modes')].filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent) }));
    assert.deepEqual(m, { hidden: 0, spill: [] });
  });
  await step('with controls: changing camera while holding stops the first one', async () => {
    await page.mouse.move(...await box(button('Move right'))); await page.mouse.down();
    await until('moving', () => two.motion.pan > 0);
    await page.evaluate(() => [...document.querySelectorAll('nav .cam')][2].click()); // the side list picks a camera too
    await inControl('Camera 3');
    await until('stopped', () => two.motion.pan === 0, 1500);
    for (let i = 0; i < 18; i++) { assert.ok(cams.every((c) => c.motion.pan === 0), 'a camera moved again while the old button was still held'); await wait(50); }
    await page.mouse.up();
  });
  await step('with controls: large picture, all settings, and back', async () => {
    await button('Control Camera 2').click(); await button('Large picture').click();
    await page.getByRole('heading', { name: 'Camera 2', level: 1 }).waitFor(); await until('one stream', () => one.streams.size === 0 && two.streams.size === 1);
    await button('← Hall 1').click(); await inControl('Camera 2');
    await button('All settings').click();
    await until('Canon page', () => app.evaluate(({ webContents }, u) => webContents.getAllWebContents().some((w) => w.getURL() === u), `http://${two.address}/pages/`));
    await button('← Hall 1').click(); await inControl('Camera 2');
  });
  await step('with controls: choose cameras, also from another hall, and keep the choice', async () => {
    await button('Choose cameras').click();
    for (const n of ['Camera 1', 'Camera 2', 'Camera 3']) await dialog.getByLabel(n).uncheck();
    await button('Save', dialog).click(); await dialog.getByText('Choose at least one camera.').waitFor();
    await dialog.getByLabel('Camera 1').check(); await dialog.getByLabel('Balcony').check(); await shot('choose');
    await button('Save', dialog).click();
    const names = ['Camera 1', 'Hall 2, Balcony'];
    await until('two pictures', async () => (await shots3.count()) === 2); assert.deepEqual(await page.locator('.shot-name').allInnerTexts(), names);
    await button('Control Hall 2, Balcony').click(); await inControl('Hall 2, Balcony');
    await button('Murli', controls).click(); await until('preset', () => locked.log.at(-1) === 'p=1');
    await page.reload(); await until('same view after opening again', async () => (await page.locator('.shot-name').allInnerTexts()).join() === names.join());
    await button('All cameras').click(); await until('all four', async () => (await shots3.count()) === 4);
    await until('all four live', () => cams.every((c) => c.streams.size === 1));
    await button('Large picture').click(); await button('← All cameras').click(); await until('back to all four', async () => (await shots3.count()) === 4);
    await nav.getByRole('button', { name: /^Hall 1/ }).click();
    await button('Choose cameras').click(); for (const n of ['Camera 2', 'Camera 3']) await dialog.getByLabel(n).check(); await dialog.getByLabel('Balcony').uncheck(); await button('Save', dialog).click();
    await until('hall cameras again', async () => (await shots3.count()) === 3);
  });
  await step('with controls: the layout changes the arrangement, and no picture restarts', async () => {
    const choose = async (name) => { await button('Layout').click(); await page.getByRole('menuitemradio', { name, exact: true }).click(); await wait(150); };
    const boxes = () => shots3.evaluateAll((all) => all.map((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), picked: e.classList.contains('picked') }; }));
    const lines = (all, k) => new Set(all.map((b) => b[k])).size;
    const opened = [one, two, cams[2]].map((c) => [...c.streams][0]);
    await choose('One row'); let b = await boxes(); assert.deepEqual([lines(b, 'y'), lines(b, 'x')], [1, 3]);
    await choose('Two rows'); b = await boxes(); assert.deepEqual([lines(b, 'y'), lines(b, 'x')], [2, 2]);
    await choose('One large');
    for (const n of ['Camera 2', 'Camera 3']) {
      await button(`Control ${n}`).click(); await inControl(n); await wait(150); b = await boxes();
      const big = b.find((x) => x.picked), rest = b.filter((x) => !x.picked);
      assert.ok(rest.every((r) => big.w > r.w * 1.5 && big.x < r.x), `${n} is not the large one`);
    }
    await shot('with-controls-one-large');
    assert.deepEqual([one, two, cams[2]].map((c) => [...c.streams][0]), opened, 'a picture was opened again');
    await page.reload(); await until('kept after opening again', async () => { const x = await boxes(); return x.length === 3 && lines(x, 'w') === 2; });
    await button('Layout').click(); await page.keyboard.press('Escape'); assert.equal(await page.getByRole('menu').count(), 0);
    await button('Layout').click(); await page.getByRole('heading', { name: /^Presets/ }).click(); assert.equal(await page.getByRole('menu').count(), 0, 'a click elsewhere closes the choices');
    await choose('Automatic'); await button('Control Camera 1').click();
  });
  const width = () => page.evaluate(() => document.querySelector('nav')?.offsetWidth || 0);
  await step('the side panel takes any width, still works when narrow, and keeps its width', async () => {
    assert.equal(await width(), 190);
    await drag('.edge', 63, 0, { y: 60 }); assert.equal(await width(), 253);
    await drag('.edge', 2000, 0, { y: 60 }); const most = await width(); assert.ok(most > 300 && most <= 420, `${most} px`);
    await drag('.edge', -2000, 0, { y: 60 }); assert.equal(await width(), 70); await shot('narrow');
    await nav.getByRole('button', { name: /^Camera 2/ }).click(); await inControl('Camera 2');
    await page.reload(); await until('still narrow', async () => (await width()) === 70);
    await button('Edit list').click(); await wait(150); assert.equal(await width(), 190, 'changing the list needs the wide panel'); await button('Done').click(); assert.equal(await width(), 70);
    await page.locator('.grab').focus(); await page.keyboard.press('ArrowRight'); assert.equal(await width(), 80);
    await page.locator('.edge').dblclick({ position: { x: 4, y: 60 } }); assert.equal(await width(), 190, 'a double-click gives the usual width');
  });
  await step('dragging over a new camera in the list moves the bar, not that camera', async () => {
    await setDiscover([[{ address: '10.0.0.7', model: 'CR-N100', name: 'New one' }]]); await button('Scan for new cameras').click(); await page.locator('.fresh-cam').waitFor();
    const y = await page.locator('.fresh-cam').evaluate((e) => { const r = e.getBoundingClientRect(); return r.y + r.height / 2; });
    await drag('.edge', -100, 0, { y }); assert.equal(await width(), 90);
    await drag('.edge', 200, 0, { y }); assert.equal(await width(), 290); assert.equal(await page.locator('.new-hall').count(), 0);
    await page.locator('.edge').dblclick({ position: { x: 4, y: 60 } });
    await setDiscover([[]]); await button('Scan for new cameras').click(); await until('gone', async () => (await page.locator('.fresh-cam').count()) === 0);
  });
  await step('the arrow hides the side panel and brings it back, also with the keyboard', async () => {
    const picture = () => shots3.first().evaluate((e) => e.offsetWidth);
    await drag('.edge', 40, 0, { y: 60 }); const before = await picture();
    await button('Hide the side panel').click(); await wait(200); await shot('hidden'); assert.equal(await width(), 0); assert.ok(await picture() >= before, 'the pictures got smaller');
    await page.reload(); await shots3.first().waitFor(); assert.equal(await width(), 0, 'it stays hidden');
    await drag('.edge', 200, 0, { x: 8, y: 60 }); assert.equal(await width(), 0);
    await button('Show the side panel').click(); assert.equal(await width(), 230, 'it comes back as wide as it was');
    await page.keyboard.press('ControlOrMeta+B'); await until('hidden', async () => (await width()) === 0); await page.keyboard.press('ControlOrMeta+B'); await until('shown', async () => (await width()) === 230);
    await page.locator('.edge').dblclick({ position: { x: 4, y: 60 } });
  });
  await step('the bar over the settings makes them larger or smaller', async () => {
    const sizes = () => page.evaluate(() => { const h = (q) => document.querySelector(q).getBoundingClientRect().height; const b = document.querySelector('.bar b'); return { controls: Math.round(h('.controls')), picture: Math.round(h('.picture')), button: h('.bar button'), text: parseFloat(getComputedStyle(b).fontSize) * b.currentCSSZoom }; });
    const usual = await sizes();
    await drag('.divide', 0, -90, { x: 200 }); const up = await sizes(); await shot('settings-large');
    assert.ok(up.controls > usual.controls + 70 && up.button > usual.button * 1.1 && up.text > usual.text && up.text / usual.text < up.button / usual.button && up.picture < usual.picture, JSON.stringify([usual, up]));
    await page.reload(); await shots3.first().waitFor(); await wait(400); assert.deepEqual(await sizes(), up, 'the size is kept');
    await drag('.divide', 0, 500, { x: 200 }); const down = await sizes(); await shot('settings-small');
    assert.ok(down.controls <= usual.controls && down.picture >= usual.picture && down.text > 10, JSON.stringify([usual, down]));
    await page.locator('.divide').dblclick(); await wait(150); assert.deepEqual(await sizes(), usual, 'a double-click gives the automatic size');
  });
  await step('with controls: pictures stay in view in a small window', async () => {
    const size = (w, h) => app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(...s), [w, h]);
    const before = await page.evaluate(() => [innerWidth, innerHeight]);
    await size(764, 461); await wait(400);
    const seen = await page.evaluate(() => [...document.querySelectorAll('.shot')].every((e) => { const r = e.getBoundingClientRect(); return r.width > 100 && r.top >= 0 && r.right <= innerWidth && r.bottom <= document.querySelector('.controls').getBoundingClientRect().top; }));
    assert.ok(seen); await shot('with-controls-small');
    await size(...before); await wait(300);
    await button('Large pictures').click(); await until('large pictures', async () => (await page.locator('.tile img').count()) === 3);
  });

  await openCam('Camera 1');
  await page.getByRole('heading', { name: 'Camera 1' }).waitFor();
  await step('only one live picture stays open', () => until('streams closed', () => two.streams.size === 0 && one.streams.size === 1));
  await step('hold to move, let go to stop', async () => {
    await page.mouse.move(...await box(button('Move left')));
    await page.mouse.down();
    await until('moving', () => one.motion.pan < 0);
    await wait(1900); // longer than the safety limit: holding must keep it moving
    assert.ok(one.motion.pan < 0, 'it stopped while still held');
    await page.mouse.move(5, 5);
    await page.mouse.up();
    await until('stopped', () => one.motion.pan === 0, 1000);
  });
  await step('keyboard can hold and stop too', async () => {
    await button('Move up').focus();
    await page.keyboard.down('Enter'); await until('moving', () => one.motion.tilt > 0);
    await page.keyboard.up('Enter'); await until('stopped', () => one.motion.tilt === 0, 1000);
  });
  await step('leaving the camera while holding stops it', async () => {
    await page.mouse.move(...await box(button('Move right')));
    await page.mouse.down();
    await until('moving', () => one.motion.pan > 0);
    await page.evaluate(() => [...document.querySelectorAll('nav .cam')][1].click());
    await until('stopped', () => one.motion.pan === 0, 1500);
    for (let i = 0; i < 18; i++) { assert.ok(one.motion.pan === 0 && two.motion.pan === 0, 'a camera moved again while the old button was still held'); await wait(50); }
    await page.mouse.up();
    await openCam('Camera 1');
  });
  await step('losing the window stops it', async () => {
    await page.mouse.move(...await box(button('Zoom in')));
    await page.mouse.down();
    await until('zooming', () => one.motion.zoom > 0);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit('blur'));
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await until('stopped', () => one.motion.zoom === 0, 1500);
    await page.mouse.up();
  });
  await step('a frozen screen stops it', async () => {
    await page.evaluate(() => window.ptz.call('camera:active', null));
    const id = JSON.parse(fs.readFileSync(path.join(profile, 'cameras.json'), 'utf8')).cams[0].id;
    await page.evaluate((i) => window.ptz.call('camera:send', i, 'move', { x: 1, y: 0, speed: 0 }), id);
    assert.ok(one.motion.pan > 0);
    await until('stopped by the app', () => one.motion.pan === 0, 2500);
  });
  await step('movement and zoom have their own speeds, and the values are sent as they are shown', async () => {
    const hold = async (name, sent) => { const n = one.log.length; await page.mouse.move(...await box(button(name))); await page.mouse.down(); await until(`${name}: ${sent}`, () => one.log.slice(n).includes(sent)); await page.mouse.up(); await until('stopped', () => one.motion.pan === 0 && one.motion.zoom === 0, 1000); };
    for (const [name, v] of [['Slow', 300], ['Medium', 600], ['Fast', 2000], ['Very fast', 5000]]) { await button(name, speeds('Move speed')).click(); await hold('Move left', `pan=left&pan.speed.dir=${v}&tilt=stop`); }
    for (const [name, v] of [['Slow', 16], ['Medium', 48], ['Fast', 100]]) { await button(name, speeds('Zoom speed')).click(); await hold('Zoom in', `zoom=tele&zoom.speed.dir=${v}`); await hold('Zoom out', `zoom=wide&zoom.speed.dir=${v}`); }
    assert.equal(await button('Very fast', speeds('Move speed')).getAttribute('aria-pressed'), 'true', 'choosing a zoom speed changed the move speed');
  });
  await step('the gears change the speeds, for every camera, and Reset brings them back', async () => {
    const hold = async (cam, name, sent) => { const n = cam.log.length; await page.mouse.move(...await box(button(name))); await page.mouse.down(); await until(`${name}: ${sent}`, () => cam.log.slice(n).includes(sent)); await page.mouse.up(); await wait(100); };
    await button('Change the move speeds').click(); let p = panel('Move speeds'); await p.waitFor(); await shot('move-speeds');
    assert.deepEqual(await p.locator('.value').allInnerTexts(), ['3°/s', '6°/s', '20°/s', '50°/s']);
    await button('Slow speed down', p).click(); await button('Slow speed down', p).click(); await button('Very fast speed up', p).click(); await button('Medium', speeds('Move speed')).click();
    await p.getByRole('slider', { name: 'Medium speed' }).fill('15'); assert.deepEqual(await p.locator('.value').allInnerTexts(), ['2°/s', '8°/s', '20°/s', '55°/s']);
    await hold(one, 'Move left', 'pan=left&pan.speed.dir=800&tilt=stop'); // with the speeds still open
    for (let i = 0; i < 12; i++) await button('Very fast speed up', p).click(); assert.equal((await p.locator('.value').allInnerTexts())[3], '100°/s', 'the most this camera can do');
    await button('Change the zoom speeds').click(); p = panel('Zoom speeds'); await p.waitFor(); await shot('zoom-speeds'); assert.deepEqual(await p.locator('.value').allInnerTexts(), ['13%', '38%', '79%']);
    await p.getByRole('slider', { name: 'Fast speed' }).fill('99'); await hold(one, 'Zoom in', 'zoom=tele&zoom.speed.dir=127');
    await openCam('Camera 2'); await page.getByRole('heading', { name: 'Camera 2', level: 1 }).waitFor(); await button('Medium', speeds('Move speed')).click(); await hold(two, 'Move right', 'pan=right&pan.speed.dir=800&tilt=stop');
    await page.reload(); await openCam('Camera 1'); await button('Change the move speeds').click(); assert.deepEqual(await panel('Move speeds').locator('.value').allInnerTexts(), ['2°/s', '8°/s', '20°/s', '100°/s'], 'kept after opening again');
    await button('Reset', panel('Move speeds')).click(); assert.deepEqual(await panel('Move speeds').locator('.value').allInnerTexts(), ['3°/s', '6°/s', '20°/s', '50°/s']);
    await button('Change the zoom speeds').click(); assert.equal((await panel('Zoom speeds').locator('.value').allInnerTexts())[2], '100%', 'each Reset is for its own speeds'); await button('Reset', panel('Zoom speeds')).click();
    await page.keyboard.press('Escape'); await panel('Presets').waitFor(); await hold(one, 'Move left', 'pan=left&pan.speed.dir=600&tilt=stop');
  });
  await step('the line of settings: a click opens one, a second click or Escape closes it', async () => {
    assert.match(await settingLine(), /^Focus: \w+, Iris: Auto, Shutter: \S+, Gain: \S+, White balance: .+, Tint: 0, Black level: 0$/);
    const open = async () => page.locator('.options h2').allInnerTexts();
    const x = async (name) => (await panel(name).boundingBox()).x; assert.ok(await x('Presets') < await x('Movement'), 'presets on the left, movement on the right');
    await setting('Iris'); assert.deepEqual(await open(), ['Iris']); assert.equal(await panel('Presets').isVisible(), false); assert.ok(await x('Iris') < await x('Movement'), 'an open setting is on the left too'); await setting('Gain'); assert.deepEqual(await open(), ['Gain']);
    await page.locator('.bar').getByRole('button', { name: /^Gain:/ }).click(); assert.deepEqual(await open(), []); await setting('Tint'); await page.keyboard.press('Escape'); assert.deepEqual(await open(), []);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.opens), 'tint'); await setting('Focus'); await button('Close Focus').click(); await panel('Presets').waitFor();
    await setting('Shutter'); const n = one.log.length; await page.mouse.move(...await box(button('Move down'))); await page.mouse.down(); await until('moves while the options are open', () => one.motion.tilt < 0); await page.mouse.up(); await until('stopped', () => one.motion.tilt === 0, 1000); assert.ok(one.log.length > n);
  });
  await step('the button between presets and movement swaps their sides, and that is kept', async () => {
    const x = async (name) => (await panel(name).boundingBox()).x; const swap = button('Swap presets and movement');
    await page.keyboard.press('Escape'); const n = one.log.length; await swap.click(); assert.ok(await x('Movement') < await x('Presets')); assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Swap presets and movement'); await shot('swapped');
    await setting('Iris'); assert.ok(await x('Movement') < await x('Iris'), 'an open setting takes the place of the presets'); await page.keyboard.press('Escape'); assert.deepEqual(one.log.slice(n).filter((l) => /pan|tilt|zoom|^p=/.test(l)), [], 'swapping must not move the camera');
    await page.reload(); await openCam('Camera 1'); await panel('Presets').waitFor(); assert.ok(await x('Movement') < await x('Presets'), 'kept after opening again');
    const m = one.log.length; await page.mouse.move(...await box(button('Move down'))); await page.mouse.down(); await until('moves', () => one.motion.tilt < 0); await page.mouse.up(); await until('stopped', () => one.motion.tilt === 0, 1000); assert.ok(one.log.length > m);
    await swap.focus(); await page.keyboard.press('Enter'); assert.ok(await x('Presets') < await x('Movement')); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); assert.ok(await x('Presets') < await x('Movement'), 'the button keeps the focus');
  });
  await step('A+ and A− change only the text of the controls, and that is kept', async () => {
    const [plus, minus] = [button('Larger text'), button('Smaller text')];
    const look = () => page.evaluate(() => { const px = (q) => { const e = document.querySelector(q); return Math.round(parseFloat(getComputedStyle(e).fontSize) * e.currentCSSZoom * 10) / 10; }; const at = (q) => { const r = document.querySelector(q).getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(); }; return { text: ['.bar small', '.bar b', '.speeds button', '.presets button', '.panel h2'].map(px), rest: ['main .picture', '.controls', '.pad', '.presets button', '.speeds button'].map(at).slice(0, 4).join(), side: px('nav .row') }; });
    const same = (a, b) => { const [x, y] = [a, b].map((v) => v.rest.split(',').map(Number)); assert.ok(x.every((v, i) => Math.abs(v - y[i]) <= 1), `the boxes and the picture stay: ${a.rest} / ${b.rest}`); };
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1250, 1030)); await wait(300);
    const usual = await look(); await minus.click(); const less = await look(); await shot('text-smaller');
    less.text.forEach((v, i) => assert.ok(Math.abs(usual.text[i] - v - 1) < 0.15, JSON.stringify([usual, less]))); same(less, usual); assert.equal(less.side, usual.side);
    await page.reload(); await openCam('Camera 1'); await panel('Presets').waitFor(); await wait(300); assert.deepEqual((await look()).text, less.text, 'kept after opening again');
    await plus.click(); assert.deepEqual(await look(), usual); await plus.click(); const more = await look(); assert.ok(more.text[0] > usual.text[0] + 0.8); same(more, usual);
    for (let i = 0; i < 6 && !(await page.getByText('This is the largest text that fits here.').count()); i++) await plus.click();
    await page.getByText('This is the largest text that fits here.').waitFor(); const most = await look(); await shot('text-largest'); await minus.click(); assert.ok((await look()).text[0] < most.text[0], 'clicks that could do nothing are not counted'); same(most, usual);
    for (let i = 0; i < 9 && !(await page.getByText('This is the smallest text here.').count()); i++) await minus.click();
    await page.getByText('This is the smallest text here.').waitFor(); const least = await look(); assert.ok(Math.min(...least.text) >= 8.9, JSON.stringify(least)); while ((await look()).text[0] < usual.text[0] - 0.5) await plus.click(); assert.deepEqual(await look(), usual);
  });
  await step('tint and black level', async () => {
    let p = await setting('Tint'); const wb = one.info['c.1.wb'];
    await p.getByRole('slider').fill('4'); await until('tint', () => one.info['c.1.wb.kelvin.cc'] === '4'); await button('Tint down', p).click(); await until('tint 3', () => one.info['c.1.wb.kelvin.cc'] === '3'); assert.match(await settingLine(), /Tint: \+3/);
    p = await setting('Black level'); await button('Black level down', p).click(); await until('black level', () => one.info['c.1.blacklevel'] === '-5'); assert.match(await settingLine(), /Black level: −5/); await p.getByRole('slider').fill('0'); await until('back', () => one.info['c.1.blacklevel'] === '0');
    await button('Manual', await setting('White balance')).click(); await until('manual', () => one.info['c.1.wb'] === 'manual');
    p = await setting('Tint'); await p.getByText('not used while white balance is Manual').waitFor(); assert.match(await settingLine(), /Tint: –/);
    await button(wb === 'kelvin' ? 'Kelvin' : 'Auto', await setting('White balance')).click(); await until('as before', () => one.info['c.1.wb'] === wb); p = await setting('Tint'); await p.getByRole('slider').fill('0'); await until('tint 0', () => one.info['c.1.wb.kelvin.cc'] === '0'); await page.keyboard.press('Escape');
  });
  await step('zoom slider', async () => { await page.getByLabel('Zoom', { exact: true }).fill('50'); await until('zoom', () => /^zoom=\d+$/.test(last())); });
  await step('iris: manual, step, slider', async () => {
    const p = await setting('Iris');
    assert.ok(await button('Iris up', p).isDisabled());
    await button('Manual', p).click(); await until('mode', () => one.info['c.1.me.diaphragm.mode'] === 'manual');
    await until('unlocked', () => button('Iris up', p).isEnabled(), 4000);
    await wait(400);
    await button('Iris up', p).click(); await until('step', () => one.info['c.1.me.diaphragm'] === '280');
    await p.getByRole('slider').fill('9');
    const seen = new Set();
    await until('slider', async () => { seen.add(await p.locator('.value').innerText()); return one.info['c.1.me.diaphragm'] === '560'; });
    assert.deepEqual([...seen], ['f/5.6'], 'the value jumped back while the camera was still changing');
    await p.getByText('f/5.6').waitFor();
  });
  await step('gain', async () => {
    const p = await setting('Gain');
    await button('Manual', p).click(); await until('mode', () => one.info['c.1.me.gain.mode'] === 'manual'); await wait(400);
    await p.getByRole('slider').fill('24'); await until('gain', () => one.info['c.1.me.gain'] === '120'); await p.getByText('12 dB').waitFor();
  });
  await step('shutter modes and values', async () => {
    const p = await setting('Shutter');
    await p.getByRole('slider').fill('10'); await until('speed', () => one.info['c.1.me.shutter'] === '120');
    await button('Angle', p).click(); await p.getByText('180°').waitFor();
    await button('Shutter up', p).click(); await until('angle', () => one.info['c.1.me.angle'] === '9000');
    await button('Auto', p).click(); await until('auto', () => one.info['c.1.me.shutter.mode'] === 'auto');
    await button('Speed', p).click(); await p.getByText('1/120').waitFor(); assert.match(await settingLine(), /Iris: f\/5\.6, Shutter: 1\/120, Gain: 12 dB/);
  });
  await step('white balance', async () => {
    const p = await setting('White balance');
    await button('Daylight', p).click(); await until('daylight', () => one.info['c.1.wb'] === 'daylight');
    await button('Kelvin', p).click(); await until('kelvin', () => one.info['c.1.wb'] === 'kelvin'); await wait(300);
    await p.getByRole('slider').fill('7'); await until('5600', () => one.info['c.1.wb.kelvin'] === '5600'); await p.getByText('5600 K').waitFor();
  });
  await step('manual focus', async () => {
    const p = await setting('Focus');
    await button('Manual', p).click(); await until('manual', () => one.info['c.1.focus'] === 'manual');
    await until('unlocked', () => button('Focus farther', p).isEnabled());
    await page.mouse.move(...await box(button('Focus farther', p))); await page.mouse.down(); await until('focusing', () => one.motion.focus < 0);
    await page.mouse.up(); await until('stopped', () => one.motion.focus === 0, 1000);
    await button('Focus once', p).click(); await until('once', () => last() === 'focus.action=one_shot');
  });
  await step('presets: recall, and save to an empty slot', async () => {
    await page.keyboard.press('Escape'); const p = panel('Presets');
    await button('Sisters', p).click(); await until('recall', () => last() === 'p=6');
    await button('Save this position', p).click();
    await dialog.waitFor(); await page.keyboard.type('Choir', { delay: 30 });
    await button('Save', dialog).click();
    await until('saved', () => last() === 'preset/set p=10&name=Choir&ptz=enabled&focus=disabled&exp=disabled&wb=disabled&cp=disabled&is=disabled');
    await button('Choir', p).waitFor();
  });
  await step('presets: right-click saves over one, with a choice of what to save', async () => {
    const p = panel('Presets');
    const ticks = () => dialog.getByRole('checkbox').evaluateAll((all) => all.filter((c) => c.checked).map((c) => c.closest('label').innerText.split('\n')[0]));
    const before = one.log.length;
    await button('Sisters', p).click({ button: 'right' }); await dialog.waitFor();
    assert.deepEqual([await dialog.getByLabel('Save to').inputValue(), await dialog.getByLabel('Preset name').inputValue(), await ticks()], ['6', 'Sisters', ['Position and zoom']]);
    await dialog.getByLabel('Position and zoom').uncheck(); await button('Save', dialog).click(); await dialog.getByText('Choose at least one thing to save.').waitFor();
    for (const n of ['White balance', 'Color and sharpness']) await dialog.getByLabel(n).check();
    await dialog.getByLabel('Preset name').fill('Color'); await wait(100); await shot('save-preset');
    assert.equal(one.log.length, before, 'nothing may reach the camera before Save');
    await button('Save', dialog).click();
    await until('saved', () => last() === 'preset/set p=6&name=Color&ptz=disabled&focus=disabled&exp=disabled&wb=enabled&cp=enabled&is=disabled');
    await until('new name', async () => (await button('Color', p).count()) === 1 && (await button('Sisters', p).count()) === 0);
    // It now starts with what it holds, and choosing another preset in the window starts with that one's.
    await button('Color', p).click({ button: 'right' }); await dialog.waitFor(); assert.deepEqual(await ticks(), ['White balance', 'Color and sharpness']);
    await dialog.getByLabel('Save to').selectOption('7'); assert.deepEqual([await dialog.getByLabel('Preset name').inputValue(), await ticks()], ['Brothers', ['Position and zoom']]);
    await dialog.getByLabel('Save to').selectOption(''); assert.deepEqual([await dialog.getByLabel('Preset name').inputValue(), await ticks()], ['', ['Position and zoom']]);
    await button('Cancel', dialog).click();
    // Recalling the color preset brings back the white balance and leaves the camera where it is.
    const [wb, pan] = [one.info['c.1.wb'], one.info['c.1.pan']];
    await button('Daylight', await setting('White balance')).click(); await until('daylight', () => one.info['c.1.wb'] === 'daylight');
    await button('Close White balance').click(); await button('Color', p).click(); await until('back', () => one.info['c.1.wb'] === wb); assert.equal(one.info['c.1.pan'], pan);
    await wait(500); await shot('camera');
    const spill = await page.evaluate(() => ({ groups: [...document.querySelectorAll('.modes, .speeds')].filter((g) => g.scrollWidth > g.clientWidth).map((g) => g.textContent), scroll: (() => { const m = document.querySelector('main'); return m.scrollHeight - m.clientHeight; })() }));
    assert.deepEqual(spill, { groups: [], scroll: 0 });
  });
  await step('Canon page opens inside, and outside links are blocked', async () => {
    await button('All settings').click();
    const view = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL()));
    await until('page', async () => (await view()).some((u) => u === `http://${one.address}/pages/`));
    await app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pages/')).executeJavaScript('document.querySelector("a").click()'));
    await wait(400);
    assert.ok(!(await view()).some((u) => u.includes('example.com')));
    if (shots) {
      const png = await app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pages/')).capturePage()).toPNG().toString('base64'));
      fs.writeFileSync(path.join(shots, 'canon.png'), Buffer.from(png, 'base64'));
    }
    await button('Controls').click();
    await until('closed', async () => !(await view()).some((u) => u.endsWith('/pages/')));
  });
  await step('a camera that is switched off shows as offline', async () => {
    await openCam('Camera 2'); await until('open', () => two.streams.size === 1);
    await two.stop();
    await page.getByText('Camera not answering').waitFor({ timeout: 9000 });
    await nav.getByText('Offline').waitFor();
  });
  await step('with controls: a switched off camera does not disturb the others', async () => {
    await nav.getByRole('button', { name: /^Hall 1/ }).click(); await button('With controls').click();
    await inControl('Camera 2');
    assert.ok(await button('Move left', controls).isDisabled()); assert.ok(await page.locator('.bar button').first().isDisabled());
    await until('other pictures live', () => one.streams.size === 1 && cams[2].streams.size === 1); await wait(300);
    const fits = await page.evaluate(() => { const m = [...document.querySelectorAll('.strip .message')]; return m.length === 1 && m[0].clientHeight > 60 && m[0].scrollHeight <= m[0].clientHeight; });
    assert.ok(fits, 'the message does not fit in the picture'); await shot('with-controls-off');
    await button('Control Camera 1').click(); await inControl('Camera 1');
    await button('Murli', controls).click(); await until('camera 1 still answers', () => last() === 'p=1');
    await button('Large pictures').click();
  });
  await step('a camera that never answered can be edited from its own screen', async () => {
    await nav.getByRole('button', { name: 'Add camera' }).click(); await dialog.waitFor();
    await page.keyboard.type('Wrong address', { delay: 20 }); await dialog.getByLabel('IP address').fill('127.0.0.1:9');
    await button('Add camera', dialog).click(); await dialog.getByText('did not answer').waitFor(); await button('Add anyway', dialog).click();
    await openCam('Wrong address'); await page.locator('main').getByText('Camera not answering').waitFor(); await shot('never-answered');
    await button('Edit camera').click(); await dialog.getByLabel('Camera name').click(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type('Fixed name', { delay: 20 }); await button('Save', dialog).click();
    await page.getByRole('heading', { name: 'Fixed name' }).waitFor();
    await button('Edit camera').click(); await button('Remove', dialog).click(); await button('Remove for good?', dialog).click();
    await until('removed', async () => (await nav.locator('.cam').count()) === 4);
  });
  await step('edit, reorder and remove', async () => {
    await button('Edit list').click();
    await button('Move Camera 3 up').click();
    await until('order', async () => (await nav.locator('.cam').nth(1).innerText()).includes('Camera 3'));
    await openCam('Camera 2');
    await button('Remove', dialog).click(); await button('Remove for good?', dialog).click();
    await until('removed', async () => (await nav.locator('.cam').count()) === 3);
    await nav.getByRole('button', { name: /^Hall 1/ }).click();
    await dialog.waitFor(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type('Main Hall', { delay: 30 }); await button('Save', dialog).click();
    await nav.getByText('Main Hall').waitFor();
    await button('Done').click();
  });
  await step('fits a small window', async () => {
    await openCam('Camera 1');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(764, 461));
    await wait(400);
    const spill = await page.evaluate(() => ({ page: document.documentElement.scrollWidth > innerWidth, buttons: [...document.querySelectorAll('main button, .modes')].filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent) }));
    assert.deepEqual(spill, { page: false, buttons: [] });
    const side = await page.evaluate(() => ({ halls: document.querySelector('.halls').clientHeight >= 80, foot: document.querySelector('.nav-foot').getBoundingClientRect().bottom <= innerHeight, wide: [...document.querySelectorAll('nav, .halls, .fresh, .scan')].some((e) => e.scrollWidth > e.clientWidth) }));
    assert.deepEqual(side, { halls: true, foot: true, wide: false });
    await shot('small');
  });
  await step('new versions: found by itself, or asked for', async () => {
    const says = (x) => dialog.getByText(x).waitFor(); const offer = button('Update to version 9.9.9'); const closed = () => until('closed', async () => (await dialog.count()) === 0);
    const auto = dialog.getByRole('checkbox', { name: /Install new versions automatically/ });
    await setUpdate(null); await page.locator('.app-name').click(); await dialog.waitFor(); await button('Check now', dialog).click(); await says('This is the newest version.'); await shot('updates');
    await setUpdate(false); await button('Check now', dialog).click(); await says(/did not work/);
    assert.equal(await auto.isChecked(), true); await auto.click(); await until('off', async () => !(await auto.isChecked()));
    assert.equal(await menu('Install new versions automatically'), true, 'the menu shows the same choice, and a click there turns it on again'); await until('on', () => auto.isChecked());
    await button('Close', dialog).click(); await closed();
    await setUpdate('9.9.9'); await findUpdate(); await offer.waitFor();
    assert.equal(await page.locator('.toast', { hasText: /version/i }).count() + await dialog.count(), 0, 'nothing gets in the way');
    await shot('update');
    await offer.click(); await says(/Version 9.9.9 is ready/); await shot('update-ask'); await button('Later', dialog).click(); await closed();
    await menu('Check for a new version'); await says(/Version 9.9.9 is ready/); await page.keyboard.press('Escape'); await closed();
    assert.deepEqual(await app.evaluate(() => globalThis.did), []);
    await offer.click(); await button('Restart now', dialog).click();
    await until('restart', () => app.evaluate(() => globalThis.did.join() === 'restart'));
  });
  await step('closing the app while holding stops the camera', async () => {
    await page.mouse.move(...await box(button('Move left'))); await page.mouse.down();
    await until('moving', () => one.motion.pan < 0);
    await app.close();
    await until('stopped', () => one.motion.pan === 0, 2500);
  });
  await Promise.all(cams.filter((c) => c !== two).map((c) => c.stop()));
  await finish();
})().catch((e) => { console.log(require('./open-app').results.join('\n')); console.error(e); process.exit(1); });
