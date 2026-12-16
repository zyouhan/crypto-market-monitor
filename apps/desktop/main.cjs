const {
  app,
  BrowserWindow,
  Menu,
  Notification,
  ipcMain,
  shell
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_URL = "http://localhost:3000";
const FALLBACK_URL = "http://***prod-url***/";
const NOTIFY_TITLE_LIMIT = 120;
const NOTIFY_BODY_LIMIT = 300;
const LOADING_URL = `data:text/html;charset=utf-8,${encodeURIComponent(
  `<body style="background:#080d14;color:#dbe4ef;font-family:system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
    <div style="text-align:center">
      <h1 style="font-size:20px;font-weight:600">Crypto Market Monitor</h1>
      <p style="color:#8b9bb0">正在连接监控服务…</p>
    </div>
  </body>`
)}`;

function sanitizeText(value, limit) {
  if (typeof value !== "string") {
    return "";
  }

  return value.trim().slice(0, limit);
}

function readConfiguredUrl() {
  const candidates = [
    process.env.MONITOR_URL,
    process.resourcesPath
      ? path.join(process.resourcesPath, "app-config.json")
      : null,
    path.join(__dirname, "config.json")
  ];

  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }

    try {
      if (candidate === process.env.MONITOR_URL) {
        return candidate;
      }

      const value = JSON.parse(fs.readFileSync(candidate, "utf8"));
      if (typeof value.url === "string" && value.url.trim()) {
        return value.url.trim();
      }
    } catch {
      // Try the next configuration source.
    }
  }

  return DEFAULT_URL;
}

function normalizeUrl(raw) {
  try {
    const url = new URL(raw);
    return url.toString();
  } catch {
    return DEFAULT_URL;
  }
}

function isUsableUrl(raw) {
  try {
    const url = new URL(raw);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      !raw.includes("***")
    );
  } catch {
    return false;
  }
}

app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch(
  "disable-features",
  "CalculateNativeWinOcclusion"
);
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  let mainWindow = null;

  function focusMainWindow() {
    if (!mainWindow) {
      return;
    }

    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }

    mainWindow.show();
    mainWindow.focus();
  }

  ipcMain.handle("notify:prepare", () => {
    if (process.platform !== "win32") {
      return { ok: false, message: "系统通知仅支持 Windows" };
    }

    return Notification.isSupported()
      ? { ok: true }
      : { ok: false, message: "当前系统不支持通知" };
  });

  ipcMain.handle("notify:show", (_event, payload) => {
    if (
      process.platform !== "win32" ||
      !Notification.isSupported()
    ) {
      return { ok: false, message: "当前系统不支持通知" };
    }

    const title = sanitizeText(
      payload && payload.title,
      NOTIFY_TITLE_LIMIT
    );
    const body = sanitizeText(
      payload && payload.body,
      NOTIFY_BODY_LIMIT
    );

    if (!title) {
      return { ok: false, message: "通知标题为空" };
    }

    const notification = new Notification({
      title,
      body,
      silent: true
    });

    notification.on("click", focusMainWindow);
    notification.show();

    return { ok: true };
  });

  const monitorUrl = normalizeUrl(
    process.env.MONITOR_URL || readConfiguredUrl()
  );

  app.setAppUserModelId("com.crypto.marketmonitor");

  function createWindow() {
    mainWindow = new BrowserWindow({
      name: 'main-window',
      windowStatePersistence: true,
      width: 1440,
      height: 900,
      minWidth: 960,
      minHeight: 640,
      backgroundColor: "#080d14",
      show: true,
      webPreferences: {
        preload: path.join(__dirname, "preload.cjs"),
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    mainWindow.once("ready-to-show", () => {
      mainWindow.focus();
      mainWindow.webContents.focus();
    });

    mainWindow.on("restore", () => {
      mainWindow.focus();
    });

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) {
        void shell.openExternal(url);
      }

      return { action: "deny" };
    });

    /**
     * 应用菜单被移除后，Ctrl+R / F5 等默认快捷键也随之失效，
     * 这里手动补上刷新能力：F5 / Ctrl+R 普通刷新，Ctrl+Shift+R 忽略缓存刷新。
     */
    mainWindow.webContents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown" || input.isAutoRepeat) {
        return;
      }

      const key = input.key.toLowerCase();
      const withModifier = input.control || input.meta;

      if (key === "f5" || (withModifier && key === "r")) {
        event.preventDefault();

        if (input.shift) {
          mainWindow.webContents.reloadIgnoringCache();
        } else {
          mainWindow.webContents.reload();
        }
      }
    });

    const showConnectionError = () => {
      if (!mainWindow) {
        return;
      }

      mainWindow.loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(
          `<body style="background:#080d14;color:#dbe4ef;font-family:system-ui;padding:40px">
            <h1>Crypto Market Monitor</h1>
            <p>无法连接监控页面。</p>
            <p>当前地址：${monitorUrl}</p>
            ${isUsableUrl(FALLBACK_URL) ? `<p>备用地址：${FALLBACK_URL}</p>` : ""}
            <p>请确认服务已经启动，然后按 Ctrl+R 重试。</p>
          </body>`
        )}`
      );
    };

    const loadMonitor = () => {
      if (!mainWindow) {
        return;
      }

      mainWindow.loadURL(monitorUrl).catch(() => {
        if (isUsableUrl(FALLBACK_URL)) {
          mainWindow.loadURL(FALLBACK_URL).catch(showConnectionError);
        } else {
          showConnectionError();
        }
      });
    };

    mainWindow
      .loadURL(LOADING_URL)
      .then(loadMonitor)
      .catch(showConnectionError);

    mainWindow.on("closed", () => {
      mainWindow = null;
    });

    return mainWindow;
  }

  app.on("second-instance", () => {
    if (!mainWindow) {
      createWindow();
      return;
    }

    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }

    mainWindow.focus();
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}
