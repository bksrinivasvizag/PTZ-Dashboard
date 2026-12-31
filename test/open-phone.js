'use strict';
// Shared by the phone checks: switches phone control on in the app, and opens its page in a browser, as on a phone.
const { chromium } = require('playwright-core');
const { until } = require('./open-app');

/** Edge or Chrome, whichever this computer has. */
async function browser() {
  try { return await chromium.launch({ channel: 'msedge' }); } catch { return chromium.launch({ channel: 'chrome' }); }
}

/** Switches phone control on in its window, and returns the link. The clipboard of this computer is left alone. */
async function phoneLink({ app, button, dialog }) {
  await app.evaluate(({ clipboard }) => { clipboard.writeText = (t) => { globalThis.copied = t; }; globalThis.copied = ''; });
  if (!await dialog.count()) await button('Phone control').click();
  const allow = dialog.getByRole('switch');
  if (!await allow.isChecked()) await allow.click();
  await dialog.locator('.code').waitFor();
  await button('Copy link', dialog).click();
  await until('the link', () => app.evaluate(() => globalThis.copied));
  return app.evaluate(() => globalThis.copied);
}

/** Opens the link as a phone of that size. `errors` collects what goes wrong on the page. */
async function openPhone(b, link, [width, height], { errors = [], finger = true } = {}) {
  const context = await b.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: finger, hasTouch: finger });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push(m.text()); });
  page.setDefaultTimeout(6000);
  await page.goto(link);
  const button = (name, root = page) => root.getByRole('button', { name, exact: true });
  const tab = (name) => button(name, page.getByRole('group', { name: 'Controls', exact: true })).tap();
  const cdp = await context.newCDPSession(page);
  /** Puts a finger on something. Returns how to lift it. */
  const press = async (what) => {
    const r = await what.boundingBox();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: r.x + r.width / 2, y: r.y + r.height / 2 }] });
    return () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  return { context, page, button, tab, press, errors };
}

module.exports = { browser, phoneLink, openPhone };
