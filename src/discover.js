'use strict';
// Finds Canon cameras that announce themselves on the local network.
const os = require('node:os');
const { Bonjour } = require('bonjour-service');
const { CameraClient, parseAddress } = require('./camera');

/** The camera's IPv4 address from its network announcement, or null when it is not a Canon camera. */
function addressOf(service) {
  if (!/^canon-/i.test(service.name || '')) return null;
  const ip = (service.addresses || []).find((a) => parseAddress(a));
  if (!ip) return null;
  return service.port && service.port !== 80 ? `${ip}:${service.port}` : ip;
}

/** `again` holds addresses found earlier. They stay found while they answer, even if this search misses their announcement. */
async function findCameras({ waitMs = 3000, again = [] } = {}) {
  const found = new Set();
  // A computer is often on several networks (cameras, Dante, VPN), so each one is searched.
  const networks = Object.values(os.networkInterfaces()).flat().filter((n) => n.family === 'IPv4' && !n.internal);
  const searches = networks.map((n) => {
    const bonjour = new Bonjour({ interface: n.address, bind: '0.0.0.0' }, () => {});
    return { bonjour, browser: bonjour.find({ type: 'http' }, (s) => { const a = addressOf(s); if (a) found.add(a); }) };
  });
  const repeat = setTimeout(() => searches.forEach((s) => s.browser.update()), waitMs / 3); // the first question can get lost
  await new Promise((r) => setTimeout(r, waitMs));
  clearTimeout(repeat);
  for (const { bonjour } of searches) bonjour.destroy();
  const list = await Promise.all([...new Set([...found, ...again])].map(async (address) => {
    const client = new CameraClient({ address });
    try {
      const { model, name } = await client.describe();
      return { address, model: model || 'Canon camera', name: /^camera$/i.test(name) ? '' : name }; // "Camera" is what Canon calls every new one
    } catch { return found.has(address) ? { address, model: 'Canon camera', name: '' } : null; } finally { client.close(); }
  }));
  return list.filter(Boolean).sort((a, b) => a.address.localeCompare(b.address, 'en', { numeric: true }));
}

module.exports = { findCameras, addressOf, SCAN_EVERY_MS: 10 * 60 * 1000 };
