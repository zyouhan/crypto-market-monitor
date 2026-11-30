const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktopBridge", {
  isDesktop: true,
  prepareNotifications: () => ipcRenderer.invoke("notify:prepare"),
  showNotification: (payload) =>
    ipcRenderer.invoke("notify:show", payload)
});
