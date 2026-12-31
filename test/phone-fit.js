'use strict';
// Checks that every screen of the phone page fits: nothing scrolls except a long list of presets, every button is on the screen and can be tapped.
// Usage: node test/phone-fit.js [folder for screenshots] [path to a built app] [part]
// Parts: "tall" or "wide" screens, which can run at the same time, or sizes such as "320x454,568x270". Without one, all run.
const assert = require('node:assert/strict');
const { fakeCamera } = require('./fake-camera');
const { openApp, until, wait } = require('./open-app');
const { browser, phoneLink, openPhone } = require('./open-phone');

const [, , shots, , PART] = process.argv;
// What is left of the screen inside the browser. The smallest is an iPhone SE of 2016.
const TALL = [[320, 454], [360, 560], [375, 548], [390, 664], [412, 780], [430, 932], [768, 954], [600, 560]];
const WIDE = [[568, 270], [667, 330], [844, 340], [1024, 690], [1366, 650], [1920, 950]];
const NAMES = ['PTZ-1 Center', 'Room-2 Stage 2', 'Room-2 Right', 'Balcony with a rather long name', 'Side', 'Stage left', 'Stage right', 'Door', 'Garden', 'Kitchen', 'Office', 'Hall door'];
const HALLS = [['One', 1], ['Two', 2], ['Hall with a rather long name', 4], ['Five', 5]]; // and all twelve together

/** Everything that is wrong on the screen now. An empty list is good. */
const problems = (page) => page.evaluate(() => {
  const out = [], list = document.querySelector('.presets')?.getBoundingClientRect();
  const away = (e) => { if (!e.closest('.presets')) return false; const r = e.getBoundingClientRect(), y = r.y + r.height / 2; return y < list.top || y > list.bottom; };
  const seen = (e) => e.checkVisibility({ visibilityProperty: true }) && e.getClientRects().length && !away(e);
  const name = (e) => `${e.className || e.tagName}:${(e.getAttribute('aria-label') || e.textContent || '').slice(0, 24)}`;
  const top = document.querySelector('.sheet') || document;
  for (const e of top.querySelectorAll('button, input, select')) {
    if (!seen(e)) continue;
    const r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) out.push(`outside ${name(e)}`);
    else if (!hit || !(e.contains(hit) || hit.closest('label')?.contains(e))) out.push(`covered ${name(e)} by ${hit && name(hit)}`);
    if (e.type !== 'checkbox' && (r.height < (e.matches('.shot') ? 24 : 28) || r.width < 34)) out.push(`too small for a finger ${name(e)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    if (e.tagName === 'BUTTON' && !e.matches('.hall') && e.scrollWidth > e.clientWidth + 1) out.push(`too full ${name(e)}`);
  }
  for (const e of top.querySelectorAll('.page, .body, .controls, .sheet, .cells, .opened, .choices, .line, .between, .speeds, .move, .pad, .every, .cell, .side, .strip, header, .cells button, .two label')) if (seen(e) && (e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1)) out.push(`too full ${name(e)} ${e.scrollWidth}x${e.scrollHeight} in ${e.clientWidth}x${e.clientHeight}`);
  for (const p of document.querySelectorAll('.big, .shot-picture')) { const r = p.getBoundingClientRect(); if (Math.abs(r.width / r.height - 16 / 9) > 0.05) out.push(`shape ${Math.round(r.width)}x${Math.round(r.height)}`); if (r.right > innerWidth + 1 || r.bottom > innerHeight + 1) out.push('picture outside'); }
  if (document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth) out.push('the page scrolls');
  return [...new Set(out)];
});

(async () => {
  const cams = await Promise.all(NAMES.map((name) => fakeCamera({ model: 'CR-N100', name })));
  for (let i = 10; i <= 40; i++) { cams[1].info[`p.${i}.content`] = 'enabled'; cams[1].info[`p.${i}.name.utf8`] = `preset${i}`; }
  const opened = await openApp();
  const { page, step, finish } = opened;
  const halls = {};
  const first = await page.evaluate(async () => (await window.ptz.call('start')).value.config.halls[0].id);
  let n = 0;
  for (const [name, count] of HALLS) {
    halls[name] = await page.evaluate(async ([nm, id]) => (await window.ptz.call('hall:save', { name: nm, ...(id ? { id } : {}) })).value, [name, n ? null : first]) || first;
    for (let i = 0; i < count; i++, n++) await page.evaluate((c) => window.ptz.call('camera:save', c), { name: NAMES[n], address: cams[n].address, hall: halls[name] });
  }
  const link = await phoneLink(opened);
  const b = await browser();
  const errors = [];
  const sizes = PART === 'tall' ? TALL : PART === 'wide' ? WIDE : PART ? PART.split(',').map((s) => s.split('x').map(Number)) : [...TALL, ...WIDE];
  const phone = await openPhone(b, link, sizes[0], { errors });
  const { page: p, button, tab } = phone;
  await p.locator('.big').waitFor();
  const toHall = async (name) => { await p.locator('.hall').tap(); await p.getByRole('dialog').getByRole('button', { name: new RegExp(`^${name}`) }).tap(); };
  let what = '';
  const bad = [];
  const look = async (name) => { await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); let list = await problems(p); if (list.length) { await wait(500); list = await problems(p); } if (list.length) { bad.push(`${name}: ${list.slice(0, 4).join('; ')}`); if (shots) await p.screenshot({ path: `${shots}/bad-${what}-${name.replace(/\W+/g, '-')}.png` }); } };

  for (const [w, h] of sizes) await step(`${w} x ${h}`, async () => {
    what = `${w}x${h}`; bad.length = 0;
    await p.setViewportSize({ width: w, height: h });
    const report = {};
    for (const [hall, count] of [...HALLS, ['All cameras', NAMES.length]]) {
      await toHall(hall);
      await until('the hall', async () => (await p.locator('.strip .shot').count()) === (count > 1 ? count : 0));
      await until('the controls', async () => (await p.locator('.body > p:not(.hint)').count()) === 0);
      report[hall] = await p.locator('.big').evaluate((e) => Math.round(e.getBoundingClientRect().width));
      for (const t of ['Movement', 'Presets', 'Settings']) { await tab(t); await look(`${hall} ${t}`); if (shots && hall.startsWith('Hall')) await p.screenshot({ path: `${shots}/${what}-${t}.png` }); }
      if (hall === 'Two') {
        for (const s of ['Focus', 'Iris', 'Shutter', 'Gain', 'White balance', 'Tint', 'Black level']) { await p.locator('.cells button', { hasText: s }).tap(); await look(`setting ${s}`); }
        await p.locator('.strip .shot').nth(1).tap(); await tab('Presets'); await look('forty presets');
        await button('Save this position').tap(); await look('save'); await button('Cancel').tap();
      }
      if (count > 1) { await button('All pictures').tap(); await until('all', async () => (await p.locator('.cell').count()) === count); await look(`${hall} all pictures`); if (shots && count > 3) await p.screenshot({ path: `${shots}/${what}-all-${count}.png` }); await button('One picture').tap(); }
    }
    await p.locator('.hall').tap(); await look('halls'); await p.getByRole('dialog').getByRole('button', { name: /^Two/ }).tap();
    console.log(`     ${what}: large picture ${Object.values(report).join(', ')} px wide`);
    if (bad.length) throw new Error(bad.join(' | '));
  });
  await step('nothing went wrong on the phone page', () => assert.deepEqual(errors, []));
  await b.close();
  await Promise.all(cams.map((c) => c.stop()));
  await finish();
})().catch((e) => { console.error(e); process.exit(1); });
