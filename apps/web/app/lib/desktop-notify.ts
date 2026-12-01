import {
  formatPrice,
  signalCandleLabel,
  signalEventLabel
} from "./format";
import type { MonitorItem, MonitorSignalItem } from "../types";

export interface DesktopNotifySettings {
  enabled: boolean;
}

export const DEFAULT_DESKTOP_NOTIFY_SETTINGS: DesktopNotifySettings = {
  enabled: false
};

export interface DesktopNotifyResult {
  ok: boolean;
  message?: string;
}

interface DesktopBridge {
  isDesktop: true;
  prepareNotifications: () => Promise<DesktopNotifyResult>;
  showNotification: (payload: {
    title: string;
    body: string;
    tag?: string;
  }) => Promise<DesktopNotifyResult>;
}

declare global {
  interface Window {
    desktopBridge?: DesktopBridge;
  }
}

const STORAGE_KEY = "crypto-market-monitor:desktop-notify";

export function loadDesktopNotifySettings(): DesktopNotifySettings {
  if (typeof window === "undefined") {
    return { ...DEFAULT_DESKTOP_NOTIFY_SETTINGS };
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);

    if (!raw) {
      return { ...DEFAULT_DESKTOP_NOTIFY_SETTINGS };
    }

    const parsed = JSON.parse(raw) as Partial<DesktopNotifySettings>;

    if (!parsed || typeof parsed !== "object") {
      return { ...DEFAULT_DESKTOP_NOTIFY_SETTINGS };
    }

    return { enabled: parsed.enabled === true };
  } catch {
    return { ...DEFAULT_DESKTOP_NOTIFY_SETTINGS };
  }
}

export function saveDesktopNotifySettings(
  settings: DesktopNotifySettings
): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(settings)
    );
  } catch {
    // localStorage 不可用时静默降级
  }
}

export function isDesktopNotifySupported(): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  return (
    Boolean(window.desktopBridge) || "Notification" in window
  );
}

/**
 * 打开开关时调用：桌面壳里等价于“确认可用”，浏览器里申请通知权限。
 * 必须由用户点击触发，浏览器要求用户手势。
 */
export async function prepareDesktopNotifications(): Promise<DesktopNotifyResult> {
  if (typeof window === "undefined") {
    return { ok: false, message: "当前环境不支持系统通知" };
  }

  if (window.desktopBridge) {
    try {
      return await window.desktopBridge.prepareNotifications();
    } catch (error) {
      return {
        ok: false,
        message:
          error instanceof Error
            ? error.message
            : "桌面通知初始化失败"
      };
    }
  }

  if (!("Notification" in window)) {
    return { ok: false, message: "浏览器不支持系统通知" };
  }

  if (window.Notification.permission === "granted") {
    return { ok: true };
  }

  if (window.Notification.permission === "denied") {
    return {
      ok: false,
      message: "浏览器已拒绝通知权限，请在站点设置里允许后重试"
    };
  }

  try {
    const permission =
      await window.Notification.requestPermission();

    return permission === "granted"
      ? { ok: true }
      : { ok: false, message: "未授予通知权限" };
  } catch {
    return { ok: false, message: "通知权限申请失败" };
  }
}

function buildPayload(
  signal: MonitorSignalItem,
  monitor?: MonitorItem
): { title: string; body: string; tag: string } {
  const title = `${signal.symbol} · ${signalCandleLabel(
    signal
  )} ${signalEventLabel(signal)}`;
  const body = `价格 ${formatPrice(signal.price)} · ${
    signal.monitor_name ?? monitor?.name ?? "监控项"
  }`;

  return { title, body, tag: `signal-${signal.id}` };
}

function showWebNotification(payload: {
  title: string;
  body: string;
  tag: string;
}): boolean {
  if (!("Notification" in window)) {
    return false;
  }

  if (window.Notification.permission !== "granted") {
    return false;
  }

  try {
    const notification = new window.Notification(
      payload.title,
      {
        body: payload.body,
        tag: payload.tag,
        silent: true
      }
    );

    notification.onclick = () => {
      window.focus();
      notification.close();
    };

    return true;
  } catch {
    // 部分浏览器在无权限时会抛错，忽略即可
    return false;
  }
}

/**
 * 弹一条系统通知，返回是否真正发出去。
 *
 * 调用方用返回值决定还要不要显示站内 toast：系统通知成功时不再重复提示。
 */
export async function showSignalNotification(
  signal: MonitorSignalItem,
  monitor?: MonitorItem
): Promise<boolean> {
  if (typeof window === "undefined") {
    return false;
  }

  const payload = buildPayload(signal, monitor);

  if (window.desktopBridge) {
    try {
      const result =
        await window.desktopBridge.showNotification(payload);

      return result.ok === true;
    } catch {
      return false;
    }
  }

  return showWebNotification(payload);
}

export function showTestNotification(): void {
  if (typeof window === "undefined") {
    return;
  }

  const payload = {
    title: "Crypto Market Monitor",
    body: "系统通知已开启，触发信号时会在这里提醒你",
    tag: "desktop-notify-test"
  };

  if (window.desktopBridge) {
    void window.desktopBridge
      .showNotification(payload)
      .catch(() => undefined);
    return;
  }

  showWebNotification(payload);
}
