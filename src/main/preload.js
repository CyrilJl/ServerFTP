'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = new Set(['tick', 'audit', 'state', 'toast', 'ftptest']);

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  call: async (method, ...args) => {
    const r = await ipcRenderer.invoke('rpc', method, args);
    if (!r.ok) throw new Error(r.error);
    return r.data;
  },
  on: (channel, cb) => {
    if (!EVENTS.has(channel)) throw new Error('canal inconnu');
    ipcRenderer.on(channel, (_e, payload) => cb(payload));
  },
});
