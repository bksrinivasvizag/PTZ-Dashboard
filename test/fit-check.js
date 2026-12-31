'use strict';
// Checks that every screen fits the window: nothing scrolls except a long list of presets, and every button is visible and can be clicked.
// Usage: node test/fit-check.js [folder for screenshots] [path to a built app] [parts]
// Parts: "narrow", "widest" or "hidden" for the side panel, and "layouts" or "options" to check only those. For example "narrow,layouts".
const assert = require('node:assert/strict');
const { fakeCamera } = require('./fake-camera');
const { openApp, until, wait } = require('./open-app');

const SIZES = [[1925, 934], [1332, 835], [764, 461], [1024, 846], [2400, 1250], [1500, 470], [780, 1000]]; // the third is the smallest the window can be on Windows; measured below, because the frame is thinner on a Mac
const PARTS = (process.argv[4] || '').split(',');
const [LAYOUTS, OPTIONS] = ['layouts', 'options'].map((p) => PARTS.includes(p));
const PANEL = ['narrow', 'widest', 'hidden'].find((p) => PARTS.includes(p));
const NAMES = ['PTZ-1 Center', 'Room-2 Stage 2', 'Room-2 Right', 'Room-2 Students', 'Balcony with a rather long name', 'Side', 'Stage left', 'Stage right', 'Door', 'Garden', 'Kitchen', 'Office'];

(async () => {
  const cams = await Promise.all(NAMES.map((name) => fakeCamera({ model: 'CR-N100', name })));
  const presets = (cam, n) => { for (let i = 1; i <= 100; i++) { cam.info[`p.${i}.content`] = i <= n ? 'enabled' : 'disabled'; if (i > 9) cam.info[`p.${i}.name.utf8`] = `preset${i}`; } };
  presets(cams[0], 17); presets(cams[1], 100); presets(cams[2], 3); cams[1].info['p.2.name.utf8'] = '$NA';
  const { app, page, step, shot: save, button, dialog, nav, setUpdate, findUpdate, setFile, finish } = await openApp();
  const shot = (name) => save(PANEL ? `${name}-${PANEL}` : name);
  const drag = async (what, dx, dy, at) => { const b = await page.locator(what).boundingBox(); const x = b.x + (at?.x ?? b.width / 2), y = b.y + (at?.y ?? b.height / 2); await page.mouse.move(x, y); await page.mouse.down(); for (let i = 1; i <= 4; i++) await page.mouse.move(x + dx * i / 4, y + dy * i / 4); await page.mouse.up(); await page.mouse.move(5, 5); await wait(100); };
  const side = async (what) => { await size([2400, 1250]); if (what && what !== 'hidden') await drag('.edge', what === 'narrow' ? -2000 : 2000, 0, { y: 60 }); };
  /** Without the side panel, the halls and cameras can't be clicked: show it for a moment. */
  const inNav = async (name) => { if (PANEL === 'hidden') await button('Show the side panel').click(); await nav.getByRole('button', { name }).click(); if (PANEL === 'hidden') await button('Hide the side panel').click(); };
  const names = () => page.evaluate(() => document.querySelectorAll('nav .cam').length);
  const halls = [await page.evaluate(async () => (await window.ptz.call('start')).value.config.halls[0].id)];
  for (const name of ['Hall 2', 'Hall 3']) halls.push(await page.evaluate(async (n) => (await window.ptz.call('hall:save', { name: n })).value, name));
  let added = 0;
  const add = async (upTo, hall) => {
    if (await button('Show the side panel').count()) await button('Show the side panel').click();
    for (; added < upTo; added++) await page.evaluate((c) => window.ptz.call('camera:save', c), { name: NAMES[added], address: cams[added].address, hall });
    await until('all answer', () => page.evaluate((n) => document.querySelectorAll('nav .cam').length === n && !document.querySelector('nav .dot.wait'), upTo));
    assert.equal(await names(), upTo); if (PANEL === 'hidden') await button('Hide the side panel').click();
  };
  SIZES[2] = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(...w.getMinimumSize()); return w.getContentSize(); });
  console.log(`smallest window: ${SIZES[2].join(' x ')} inside`);
  for (const s of SIZES) s.forEach((v, i) => { s[i] = Math.max(v, SIZES[2][i]); });
  const size = async ([w, h]) => { await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(...s), [w, h]); await until(`size ${w} x ${h}`, () => page.evaluate((s) => innerWidth === s[0] && innerHeight === s[1], [w, h])); await wait(130); };

  /** Everything that is wrong on the screen now. An empty list is good. */
  const problems = () => page.evaluate(() => {
    const out = []; const list = document.querySelector('.presets')?.getBoundingClientRect();
    const scrolledAway = (e) => { if (!e.closest('.presets')) return false; const r = e.getBoundingClientRect(), y = r.y + r.height / 2; return y < list.top || y > list.bottom; };
    const seen = (e) => e.checkVisibility({ visibilityProperty: true }) && e.getClientRects().length && !scrolledAway(e);
    const name = (e) => `${e.className || e.tagName}:${(e.getAttribute('aria-label') || e.textContent || '').slice(0, 24)}`;
    for (const e of document.querySelectorAll('*:not(.presets)')) if (seen(e) && /auto|scroll/.test(getComputedStyle(e).overflowY) && (e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1)) out.push(`scrolls ${name(e)} ${e.scrollHeight}>${e.clientHeight}`);
    for (const e of document.querySelectorAll('.halls, .fresh, main')) if (seen(e) && e.offsetWidth > e.clientWidth) out.push(`scroll bar ${name(e)}`);
    if (document.documentElement.scrollHeight > innerHeight) out.push('the page scrolls');
    const top = document.querySelector('.dialog') || document.querySelector('.menu') || document;
    for (const e of top.querySelectorAll('button, input, select')) {
      if (!seen(e)) continue;
      const r = e.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) out.push(`outside ${name(e)}`);
      else if (!hit || !(e.contains(hit) || hit.closest('label')?.contains(e))) out.push(`covered ${name(e)} by ${hit && name(hit)}`);
    }
    for (const p of document.querySelectorAll('main .picture')) { const r = p.getBoundingClientRect(); if (Math.abs(r.width / r.height - 16 / 9) > 0.04) out.push(`shape ${Math.round(r.width)}x${Math.round(r.height)}`); if (r.bottom > innerHeight || r.right > innerWidth) out.push('picture outside'); }
    for (const t of document.querySelectorAll('.presets button span')) if (t.scrollHeight > t.clientHeight + 1) out.push(`preset name cut off ${t.textContent}`);
    for (const t of document.querySelectorAll(document.querySelector('.menu') ? '.menu, .menu button' : '.tile-foot, .panel, header, .bar button, .lower, .modes, .move-side, .speeds, .between, .line, .choices, .pairs, .choices button, .speeds button')) if (seen(t) && (t.scrollWidth > t.clientWidth + 1 || (t.className !== 'between' && t.scrollHeight > t.clientHeight + 1))) out.push(`too full ${name(t)}`);
    const box = document.querySelector('.desk')?.getBoundingClientRect(), under = document.querySelector('.controls')?.getBoundingClientRect(), strip = document.querySelector('.strip')?.getBoundingClientRect();
    if (under && under.bottom > box.bottom + 1) out.push(`controls ${Math.round(under.bottom - box.bottom)} px below the window`);
    if (under && strip.bottom > under.top) out.push('the pictures are over the controls');
    const pad = document.querySelector('.pad')?.getBoundingClientRect(), room = document.querySelector('.move')?.getBoundingClientRect(); if (pad && Math.abs(pad.height - room.height) > 1) out.push('the arrows do not fill the box');
    return [...new Set(out)].slice(0, 6);
  });
  const numbers = () => page.evaluate(() => {
    const p = document.querySelector('main .picture')?.getBoundingClientRect(); const all = [...document.querySelectorAll('main .panel button')]; const texts = [...all, ...document.querySelectorAll('.bar small, .panel .name')];
    const text = (e) => parseFloat(getComputedStyle(e).fontSize) * e.currentCSSZoom;
    return `picture ${Math.round(p.width)} px wide${all.length ? `, smallest button ${Math.round(Math.min(...all.map((e) => e.getBoundingClientRect().height)))} px high, smallest text ${Math.min(...texts.map(text)).toFixed(1)} px` : ''}`;
  });
  const everySize = async (label, log) => {
    const bad = [];
    for (const s of SIZES) {
      await size(s);
      let p = await problems(); if (p.length) { await wait(500); p = await problems(); } // a busy computer needs a moment
      if (p.length) { bad.push(`${s.join('x')}: ${p.join('; ')}`); }
      if (log) console.log(`     ${label}, ${s.join(' x ')}: ${await numbers()}`);
      if (log || p.length) await shot(`${label.replace(/\W+/g, '-')}-${s.join('x')}`);
    }
    assert.ok(!bad.length, bad.join(' | '));
  };
  const views = async (n, where) => {
    if (!LAYOUTS) for (const [view, title] of [['Large pictures', 'large'], ['Small pictures', 'small'], ['With controls', 'controls']]) await step(`${where}, ${n} cameras, ${view}`, async () => { await button(view).click(); await everySize(`${title} ${n}`, n === 4 && title !== 'small'); });
    if (LAYOUTS && n > 1) {
      await button('With controls').click();
      for (const l of ['One row', 'Two rows', ...(n > 4 ? ['Three rows'] : []), 'One large', 'Automatic']) await step(`${where}, ${n} cameras, layout ${l}`, async () => {
        await size(SIZES[2]); await button('Layout').click(); await wait(60); assert.deepEqual((await problems()).join('; '), '', 'with the choices open');
        await page.getByRole('menuitemradio', { name: l, exact: true }).click(); if (l !== 'Automatic') await everySize(`layout ${l} ${n}`);
      });
    }
    await button('Large pictures').click();
  };

  await side(PANEL);

  if (OPTIONS) {
    await add(4, halls[0]); await button('With controls').click();
    const picture = () => page.evaluate(() => { const r = document.querySelector('main .picture').getBoundingClientRect(); return [r.x, r.y, r.width].map(Math.round).join(); });
    const before = {}; for (const s of SIZES) { await size(s); before[s] = await picture(); }
    const each = async (where) => { for (const o of ['focus', 'iris', 'shutter', 'gain', 'wb', 'tint', 'black', 'move', 'zoom']) await step(`${where}, open: ${o}`, async () => {
      const b = page.locator(`[data-opens=${o}]`); await b.click(); await everySize(`${where} open ${o}`);
      await size(SIZES[2]); await shot(`${where}-open-${o}`); if (where === 'hall') { assert.equal(await picture(), before[SIZES[2]], 'the pictures moved'); await size(SIZES[1]); assert.equal(await picture(), before[SIZES[1]], 'the pictures moved'); }
      await b.click(); }); };
    await each('hall');
    for (const [what, to] of [['largest', -2000], ['smallest', 2000]]) await step(`the ${what} controls`, async () => { await size(SIZES[1]); await drag('.divide', 0, to, { x: 100 }); await everySize(`${what} controls`, true); await page.locator('[data-opens=wb]').click(); await everySize(`${what} controls open wb`); await page.locator('[data-opens=move]').click(); await everySize(`${what} controls open move`); await page.keyboard.press('Escape'); await size(SIZES[1]); await page.locator('.divide').dblclick(); });
    await button('Large pictures').click(); await inNav(/^PTZ-1 Center/); await page.locator('.lone').waitFor(); await each('camera');
    await Promise.all(cams.map((c) => c.stop())); return finish();
  }
  for (const n of [1, 2, 4, 6]) { await add(n, halls[0]); await views(n, 'one hall'); }
  if (LAYOUTS) { await add(12, halls[1]); await inNav('All cameras'); await views(12, 'all cameras'); await Promise.all(cams.map((c) => c.stop())); return finish(); }
  await step('one camera, 17 presets', async () => { await inNav(/^PTZ-1 Center/); await page.locator('.lone').waitFor(); await everySize('camera', true); assert.equal(await page.locator('.presets button').count(), 17); });
  await step('one camera, 100 presets: the list scrolls', async () => {
    await inNav(/^Room-2 Stage 2/); await page.getByRole('heading', { name: 'Room-2 Stage 2', level: 1 }).waitFor(); await until('presets', async () => (await page.locator('.presets button').count()) > 17); await everySize('camera 100 presets');
    await size(SIZES[1]); await wait(200);
    const list = page.locator('.presets'); const seen = () => list.evaluate((l) => ({ over: l.scrollHeight > l.clientHeight, bar: l.offsetWidth > l.clientWidth, top: l.scrollTop })); const atEnd = () => list.evaluate((l) => l.scrollTop + l.clientHeight > l.scrollHeight - 8);
    assert.equal(await list.locator('button').count(), 100); assert.deepEqual(await seen(), { over: true, bar: true, top: 0 }); await shot('camera-100-presets');
    assert.equal(await page.locator('.presets button').nth(1).innerText(), 'Preset 2');
    await list.hover(); await page.mouse.wheel(0, 120); await until('scrolled', async () => (await seen()).top > 50);
    await button('preset100', list).click(); await until('recalled', () => cams[1].log.at(-1) === 'p=100'); await wait(300); assert.ok(await atEnd(), 'the list jumped back');
    await button('preset100', list).click({ button: 'right' }); await dialog.waitFor(); assert.equal(await dialog.getByLabel('Save to').inputValue(), '100'); await everySize('save'); await button('Cancel', dialog).click();
  });
  await step('one camera, movement on the left', async () => {
    const swap = button('Swap presets and movement'); await size(SIZES[1]); await swap.click(); await everySize('swapped', true);
    for (const o of ['wb', 'move']) { await page.locator(`[data-opens=${o}]`).click(); await everySize(`swapped open ${o}`); } await page.keyboard.press('Escape'); await size(SIZES[1]); await swap.click();
  });
  for (const [name, by] of [['Larger text', 'larger'], ['Smaller text', 'smaller']]) await step(`one camera, ${by} text`, async () => {
    await size([1250, 1030]); for (let i = 0; i < 4; i++) await button(name).click(); await everySize(`${by} text`, true);
    for (const o of ['focus', 'shutter', 'wb', 'move', 'zoom']) { await page.locator(`[data-opens=${o}]`).click(); await everySize(`${by} text, open ${o}`); } await page.keyboard.press('Escape');
    await size([1250, 1030]); const more = () => page.evaluate(() => parseFloat(document.querySelector('.desk').style.getPropertyValue('--more'))); while (await more()) await button(by === 'larger' ? 'Smaller text' : 'Larger text').click();
  });
  await add(9, halls[1]); await add(12, halls[2]);
  await inNav('All cameras'); await views(12, 'all cameras');
  if (PANEL !== 'hidden') await step('the side list, with 12 halls', async () => {
    for (let i = 4; i <= 12; i++) await page.evaluate((x) => window.ptz.call('hall:save', { name: `Hall ${x}` }), i);
    await setUpdate('10.10.10'); await findUpdate(); await button('Update to version 10.10.10').waitFor(); // from here on with the button for a new version
    await nav.getByRole('button', { name: /^Hall 2/ }).click(); await everySize('side list');
    await nav.getByRole('button', { name: /^Hall 1( |$)/ }).click(); await everySize('side list, 6 cameras open'); await size(SIZES[2]); await shot('side-list-6');
    const text = await page.evaluate(() => { const e = document.querySelector('nav .hall'); return parseFloat(getComputedStyle(e).fontSize) * e.currentCSSZoom; });
    console.log(`     12 halls in the smallest window: hall names ${text.toFixed(1)} px high`); assert.ok(text >= 8, `the hall names are only ${text} px`);
    await nav.getByRole('button', { name: /^Hall 2/ }).click(); await wait(200); await shot('side-list'); assert.ok((await nav.innerText()).includes('Stage left'), 'the cameras of the open hall stay listed');
    await button('Edit list').click(); await wait(200); assert.deepEqual(await problems(), []); await shot('edit-list'); await button('Back up').click(); await dialog.waitFor(); await everySize('back up'); await button('Cancel', dialog).click();
    const file = require('node:path').join(require('node:os').tmpdir(), `ptz-fit-${process.pid}-${'long name '.repeat(9)}.json`); require('node:fs').writeFileSync(file, '{"kind":"ptz-dashboard-backup"}'); await setFile(file);
    await button('Restore').click(); await dialog.waitFor(); await everySize('restore'); await button('Cancel', dialog).click(); require('node:fs').rmSync(file); await button('Done').click();
  });
  await step('windows on top: choose cameras, add camera', async () => {
    await button('With controls').click(); await button('Choose cameras').click(); await dialog.waitFor(); await everySize('choose'); await size(SIZES[2]); await shot('choose'); await button('Cancel', dialog).click();
    if (PANEL !== 'hidden') { await button('Add camera', nav).click(); await dialog.waitFor(); await everySize('add'); await button('Cancel', dialog).click(); }
    if (PANEL !== 'hidden') { await button('Update to version 10.10.10').click(); await dialog.waitFor(); await everySize('new version'); await button('Later', dialog).click(); }
    await button('Large pictures').click();
  });
  await step('a camera that is switched off, in the smallest pictures', async () => {
    await inNav('All cameras'); await button('Large pictures').click(); await size(SIZES[2]); await cams[2].stop(); await page.locator('.tile').getByText('Camera not answering').waitFor({ timeout: 12000 }); await wait(200);
    assert.ok(await page.locator('.tile .message').evaluate((m) => m.scrollHeight <= m.clientHeight + 1 && m.scrollWidth <= m.clientWidth + 1), 'the message does not fit'); await shot('off'); await everySize('off');
    await inNav(/^Hall 1( |$)/); await inNav(/^Room-2 Right/); await page.locator('.lone').waitFor(); await everySize('camera off');
  });
  await Promise.all(cams.filter((c, i) => i !== 2).map((c) => c.stop()));
  await finish();
})().catch((e) => { console.log(require('./open-app').results.join('\n')); console.error(e); process.exit(1); });
