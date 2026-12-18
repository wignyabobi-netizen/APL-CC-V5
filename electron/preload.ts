import { contextBridge, ipcRenderer } from 'electron';

const ALLOWED_MENU_ACTIONS = new Set([
  'new-chat',
  'command-palette',
  'open-settings',
  'open-diagnostics',
  'open-about',
  'export-markdown',
  'toggle-sidebar',
  'check-updates',
]);

const api = Object.freeze({
  isDesktop: true as const,
  platform: process.platform,
  appVersion: process.env.APL_CC_APP_VERSION || '3.0.0',
  bridge: Object.freeze({
    getInfo: () => ipcRenderer.invoke('apl:bridge:getInfo'),
    getToken: () => ipcRenderer.invoke('apl:bridge:getToken'),
    restart: () => ipcRenderer.invoke('apl:bridge:restart'),
  }),
  secrets: Object.freeze({
    isAvailable: () => ipcRenderer.invoke('apl:secrets:isAvailable'),
    getStatus: () => ipcRenderer.invoke('apl:secrets:status'),
    get: (key: 'bridgeToken' | 'freeLlmApiKey') => ipcRenderer.invoke('apl:secrets:get', key),
    set: (key: 'bridgeToken' | 'freeLlmApiKey', value: string) =>
      ipcRenderer.invoke('apl:secrets:set', key, value),
    delete: (key: 'bridgeToken' | 'freeLlmApiKey') =>
      ipcRenderer.invoke('apl:secrets:delete', key),
  }),
  dialog: Object.freeze({
    pickLocalFiles: (options?: { multiple?: boolean; acceptExtensions?: string[] }) =>
      ipcRenderer.invoke('apl:dialog:pickLocalFiles', options || {}),
  }),
  logs: Object.freeze({
    exportRedacted: (extraLines?: string[]) =>
      ipcRenderer.invoke('apl:logs:exportRedacted', Array.isArray(extraLines) ? extraLines : []),
  }),
  migration: Object.freeze({
    migrateFromWeb: (payload: Record<string, unknown>) =>
      ipcRenderer.invoke('apl:migration:migrateFromWeb', payload),
  }),
  updater: Object.freeze({
    checkForUpdates: () => ipcRenderer.invoke('apl:updater:checkForUpdates'),
  }),
  setLanguage: (lang: 'id' | 'en') =>
    ipcRenderer.invoke('apl:app:setLanguage', lang === 'en' ? 'en' : 'id'),
  onMenuAction: (listener: (action: string) => void) => {
    if (typeof listener !== 'function') return () => {};
    const wrapped = (_event: Electron.IpcRendererEvent, action: unknown) => {
      if (typeof action === 'string' && ALLOWED_MENU_ACTIONS.has(action)) {
        listener(action);
      }
    };
    ipcRenderer.on('apl:menu:action', wrapped);
    return () => {
      ipcRenderer.removeListener('apl:menu:action', wrapped);
    };
  },
  openExternal: (url: string) => ipcRenderer.invoke('apl:shell:openExternal', url),
});

contextBridge.exposeInMainWorld('aplDesktop', api);
