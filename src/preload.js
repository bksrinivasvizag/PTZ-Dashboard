'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const CALLS = ['start', 'camera:save', 'camera:remove', 'camera:order', 'camera:retry', 'camera:active', 'camera:test', 'camera:find', 'camera:send', 'hall:save', 'hall:remove', 'phone:get', 'phone:set', 'phone:copy', 'speeds', 'backup:save', 'backup:choose', 'backup:restore', 'stop-all', 'canon:show', 'canon:hide', 'update:check', 'update:auto', 'update:restart', 'update:page'];
const EVENTS = ['config', 'status', 'need-login', 'canon-failed', 'scan', 'unlocking', 'update', 'update-open', 'backup-open', 'phone', 'phone-open'];

contextBridge.exposeInMainWorld('ptz', {
  call: (name, ...args) => (CALLS.includes(name) ? ipcRenderer.invoke(name, ...args) : Promise.resolve({ ok: false, error: 'Unknown request.' })),
  on: (name, fn) => { if (EVENTS.includes(name)) ipcRenderer.on(name, (_e, data) => fn(data)); }
});
