// electron/preload.ts
var import_electron = require("electron");
var ALLOWED_MENU_ACTIONS = /* @__PURE__ */ new Set([
  "new-chat",
  "command-palette",
  "open-settings",
  "open-diagnostics",
  "open-about",
  "export-markdown",
  "toggle-sidebar",
  "check-updates"
]);
var api = Object.freeze({
  isDesktop: true,
  platform: process.platform,
  appVersion: process.env.APL_CC_APP_VERSION || "3.0.0",
  bridge: Object.freeze({
    getInfo: () => import_electron.ipcRenderer.invoke("apl:bridge:getInfo"),
    getToken: () => import_electron.ipcRenderer.invoke("apl:bridge:getToken"),
    restart: () => import_electron.ipcRenderer.invoke("apl:bridge:restart")
  }),
  secrets: Object.freeze({
    isAvailable: () => import_electron.ipcRenderer.invoke("apl:secrets:isAvailable"),
    getStatus: () => import_electron.ipcRenderer.invoke("apl:secrets:status"),
    get: (key) => import_electron.ipcRenderer.invoke("apl:secrets:get", key),
    set: (key, value) => import_electron.ipcRenderer.invoke("apl:secrets:set", key, value),
    delete: (key) => import_electron.ipcRenderer.invoke("apl:secrets:delete", key)
  }),
  dialog: Object.freeze({
    pickLocalFiles: (options) => import_electron.ipcRenderer.invoke("apl:dialog:pickLocalFiles", options || {})
  }),
  logs: Object.freeze({
    exportRedacted: (extraLines) => import_electron.ipcRenderer.invoke("apl:logs:exportRedacted", Array.isArray(extraLines) ? extraLines : [])
  }),
  migration: Object.freeze({
    migrateFromWeb: (payload) => import_electron.ipcRenderer.invoke("apl:migration:migrateFromWeb", payload)
  }),
  updater: Object.freeze({
    checkForUpdates: () => import_electron.ipcRenderer.invoke("apl:updater:checkForUpdates")
  }),
  setLanguage: (lang) => import_electron.ipcRenderer.invoke("apl:app:setLanguage", lang === "en" ? "en" : "id"),
  onMenuAction: (listener) => {
    if (typeof listener !== "function") return () => {
    };
    const wrapped = (_event, action) => {
      if (typeof action === "string" && ALLOWED_MENU_ACTIONS.has(action)) {
        listener(action);
      }
    };
    import_electron.ipcRenderer.on("apl:menu:action", wrapped);
    return () => {
      import_electron.ipcRenderer.removeListener("apl:menu:action", wrapped);
    };
  },
  openExternal: (url) => import_electron.ipcRenderer.invoke("apl:shell:openExternal", url)
});
import_electron.contextBridge.exposeInMainWorld("aplDesktop", api);
//# sourceMappingURL=preload.cjs.map
