'use strict';
// Checks scanning for new cameras and dragging them onto halls, in the real app with simulated cameras.
// Usage: node test/scan-check.js [folder for screenshots] [path to a built app]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fakeCamera } = require('./fake-camera');
const { openApp, until, wait, box } = require('./open-app');

(async () => {
  const one = await fakeCamera();
  const extra = await Promise.all(['Room-2 Right', 'Room-2 Students', '', 'Room-2 Stage 2'].map((name) => fakeCamera({ model: 'CR-N100', name })));
  const asFound = (i) => ({ address: extra[i].address, model: 'CR-N100', name: extra[i].info['c.1.name.utf8'] });
  const { app, page, profile, step, shot, button, dialog, nav, setDiscover, setScanEvery, finish } = await openApp();
  const fresh = nav.locator('.fresh-cam');
  const names = () => fresh.locator('b').allInnerTexts();
  const hallBox = (name) => nav.locator('.halls > div').filter({ hasText: name });
  const camCount = () => nav.locator('.cam').count();
  const dragEnded = () => until('drag ended', async () => (await nav.locator('.target').count()) === 0);
  const scanButton = button('Scan for new cameras');
  /** Starts dragging with the mouse, as a person would. */
  const pickUp = async (name) => {
    const row = fresh.filter({ hasText: name });
    await row.scrollIntoViewIfNeeded();
    const [x, y] = await box(row);
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 8, y - 12, { steps: 3 });
    await nav.locator('.new-hall').waitFor();
  };

  await step('it scans by itself when it opens', () => until('first scan', async () => (await nav.locator('.scan').innerText()).includes('Last scan'), 12000));
  await step('an empty list shows what was found', async () => {
    await setDiscover([[0, 1, 2, 3].map(asFound)]);
    await scanButton.click();
    await page.getByRole('heading', { name: '4 cameras found' }).waitFor(); await shot('scan-empty');
  });
  await step('a camera and a hall to start with', async () => {
    await button('Add camera', nav).click(); await dialog.getByLabel('Camera name').fill('Camera 1'); await dialog.getByLabel('IP address').fill(one.address);
    await button('Add camera', dialog).click(); await dialog.waitFor({ state: 'detached' });
    await button('Edit list').click(); await nav.getByRole('button', { name: /^Hall 1/ }).click();
    await dialog.waitFor(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type('Main Hall'); await button('Save', dialog).click(); await button('Done').click();
    await nav.getByRole('button', { name: /^Camera 1/ }).click(); await page.getByRole('heading', { name: 'Camera 1', level: 1 }).waitFor();
  });
  await step('new cameras are listed with their own names, known ones are not', async () => {
    await setDiscover([[{ address: one.address, model: 'CR-N300', name: 'Known' }, asFound(0), asFound(1)]]);
    await scanButton.click(); await button('Scanning…').waitFor();
    await until('two left', async () => (await names()).join() === 'Room-2 Right,Room-2 Students');
    await scanButton.waitFor();
  });
  await step('drag a new camera onto a hall', async () => {
    const before = await camCount();
    await pickUp('Room-2 Right'); await page.mouse.move(...await box(hallBox('Main Hall')), { steps: 5 });
    await nav.locator('.target.over').filter({ hasText: 'Main Hall' }).waitFor(); await shot('scan-dragging');
    await page.mouse.up();
    await until('added', async () => (await camCount()) === before + 1);
    assert.ok((await hallBox('Main Hall').innerText()).includes('Room-2 Right'));
    await until('answers', async () => (await hallBox('Main Hall').locator('.dot.wait, .dot.off').count()) === 0);
    assert.deepEqual(await names(), ['Room-2 Students']);
    await dragEnded();
    await page.getByRole('heading', { name: 'Camera 1', level: 1 }).waitFor({ timeout: 500 }); // the open camera stays open
    const saved = JSON.parse(fs.readFileSync(path.join(profile, 'cameras.json'), 'utf8')).cams.at(-1);
    assert.deepEqual([saved.name, saved.address, saved.model], ['Room-2 Right', extra[0].address, 'CR-N100']);
    await shot('scan-added');
  });
  await step('letting go outside a hall changes nothing', async () => {
    const before = await camCount();
    await pickUp('Room-2 Students'); await page.mouse.move(...await box(page.locator('main')), { steps: 5 }); await page.mouse.up();
    await dragEnded(); await wait(300);
    assert.deepEqual([await camCount(), await fresh.count()], [before, 1]);
  });
  await step('drag a new camera onto New hall, and name the hall', async () => {
    await pickUp('Room-2 Students'); await page.mouse.move(...await box(nav.locator('.new-hall')), { steps: 5 }); await page.mouse.up();
    await dialog.waitFor(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type('Small Hall', { delay: 20 }); await button('Save', dialog).click();
    await until('new hall', async () => (await nav.locator('.halls').innerText()).includes('Small Hall'));
    assert.ok((await hallBox('Small Hall').innerText()).includes('Room-2 Students'));
    assert.equal(await nav.locator('.fresh').count(), 0);
  });
  await step('the scan repeats by itself, every 10 minutes', async () => {
    assert.equal(await setScanEvery(200), 600000);
    await setDiscover([[]], 50); await scanButton.click();
    await until('three more scans', () => app.evaluate(() => globalThis.scans >= 4));
    await setDiscover([[asFound(2)]], 50); // a camera is switched on, and nobody presses anything
    await page.getByText('1 new camera found. Drag it onto a hall.').waitFor();
    await setScanEvery(600000);
  });
  await step('a click on a new camera fills in the form', async () => {
    await fresh.first().click();
    // It has no name of its own, so it gets the next free number.
    assert.deepEqual([await dialog.getByLabel('Camera name').inputValue(), await dialog.getByLabel('IP address').inputValue()], ['Camera 2', extra[2].address]);
    await button('Cancel', dialog).click();
  });
  await step('a removed camera is offered again', async () => {
    await setDiscover([[asFound(0), asFound(2)]], 50); await scanButton.click(); await wait(300);
    await button('Edit list').click(); await nav.getByRole('button', { name: /^Room-2 Right/ }).click();
    await button('Remove', dialog).click(); await button('Remove for good?', dialog).click(); await button('Done').click();
    await until('offered', async () => (await names()).includes('Room-2 Right'));
  });
  await step('fits the smallest window, with a long list of halls', async () => {
    await setDiscover([[0, 2, 3].map(asFound)], 50); await scanButton.click(); await until('three found', async () => (await fresh.count()) === 3);
    for (let i = 1; i <= 8; i++) await page.evaluate((n) => window.ptz.call('hall:save', { name: `Side hall ${n}` }), i);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(764, 461)); await wait(400);
    await shot('scan-small');
    const side = await page.evaluate(() => ({ halls: document.querySelector('.halls').clientHeight >= 80, foot: document.querySelector('.nav-foot').getBoundingClientRect().bottom <= innerHeight, wide: [...document.querySelectorAll('nav, .halls, .fresh, .scan')].filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.className) }));
    assert.deepEqual(side, { halls: true, foot: true, wide: [] });
    assert.ok(await page.evaluate(() => document.querySelector('header').getBoundingClientRect().bottom <= document.querySelector('.desk').getBoundingClientRect().top), 'the picture covers the buttons at the top');
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('header button')].every((b) => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })), true);
  });
  await step('no command was sent to a camera that was only found or added', () => assert.deepEqual(extra.map((c) => c.log), [[], [], [], []]));

  await Promise.all([one, ...extra].map((c) => c.stop()));
  await finish();
})().catch((e) => { console.error(e); process.exit(1); });
