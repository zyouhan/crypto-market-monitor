import https from "node:https";

import type {
  MonitorRecord,
  MonitorSignalRecord,
  SignalDirection
} from "../db/types";
import {
  getMonitorById,
  updateMonitorWechatPushAt,
  updateSignalPush
} from "../db/monitor-repo";
import { isSignalFresh, formatTime } from "./time";

const SENDKEY = process.env.SERVERCHAN_SENDKEY || "";

const MAX_TITLE_CHARS = 32;
const MAX_DESP_BYTES = 30_000;

function readEnvMs(
  raw: string | undefined,
  fallback: number
): number {
  const parsed = Number(raw);

  return Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : fallback;
}

/**
 * 多条信号合并成一条微信的窗口；用户允许最多 5 分钟延迟。
 */
const WECHAT_MERGE_WINDOW_MS = Math.min(
  Math.max(
    readEnvMs(process.env.WECHAT_MERGE_WINDOW_MS, 60_000),
    5_000
  ),
  300_000
);

/**
 * 同一个监控项的微信推送冷却期，默认 1 小时；0 表示关闭。
 */
const WECHAT_COOLDOWN_MS = readEnvMs(
  process.env.WECHAT_COOLDOWN_MS,
  3_600_000
);

interface ServerChanResponse {
  code?: number;
  message?: string;
  data?: unknown;
  errno?: number;
  error?: string;
}

interface SignalConditionSnapshot {
  kind?: string;
  role?: string;
  interval?: string;
  summary?: string;
  statusText?: string;
  display?: Array<{
    label?: string;
    value?: string;
  }>;
}

export function isServerchanConfigured(): boolean {
  return Boolean(SENDKEY);
}

function directionLabel(
  direction: SignalDirection | null
): string {
  if (direction === "BULL") {
    return "看涨/做多";
  }

  if (direction === "BEAR") {
    return "看跌/做空";
  }

  return "方向未知";
}

function displayDirection(
  signal: MonitorSignalRecord
): string {
  if (
    signal.event_type === "CANDLE_TOP" ||
    signal.event_type === "CANDLE_BOTTOM"
  ) {
    let pattern = "";

    try {
      const payload = JSON.parse(signal.payload ?? "{}") as {
        pattern_label?: unknown;
      };

      if (typeof payload.pattern_label === "string") {
        pattern = payload.pattern_label;
      }
    } catch {
      pattern = "";
    }

    const side =
      signal.event_type === "CANDLE_TOP" ? "见顶" : "见底";

    return pattern ? `[${side}] ${pattern}` : `[${side}] K线形态`;
  }

  if (signal.event_type === "LONG_ZONE_START") {
    return "进入多头区间";
  }

  if (signal.event_type === "LONG_ZONE_EXHAUST") {
    return "多头区间衰竭";
  }

  if (signal.event_type === "SHORT_ZONE_START") {
    return "进入空头区间";
  }

  if (signal.event_type === "SHORT_ZONE_EXHAUST") {
    return "空头区间衰竭";
  }

  if (signal.event_type === "DIF_ZERO_UP") {
    return "DIF 上穿零轴";
  }

  if (signal.event_type === "DIF_ZERO_DOWN") {
    return "DIF 下穿零轴";
  }

  if (signal.event_type === "KDJ_J_UP_K") {
    return "J 上穿 K";
  }

  if (signal.event_type === "KDJ_J_DOWN_K") {
    return "J 下穿 K";
  }

  if (signal.event_type === "STOP_LOSS_HIT") {
    return "止损触发";
  }

  if (signal.event_type === "TRADE_1R") {
    return "达到1R";
  }

  if (signal.event_type === "TRADE_BREAKEVEN") {
    return "回到入场价";
  }

  if (
    signal.event_type === "VOLUME_SPIKE" ||
    signal.event_type === "PRICE_LEVEL"
  ) {
    if (signal.direction === "BULL") {
      return "向上";
    }

    if (signal.direction === "BEAR") {
      return "向下";
    }

    return "方向未知";
  }

  return directionLabel(signal.direction);
}

function formatNumber(
  value: number | null | undefined,
  digits = 8
): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "--";
  }

  return value.toLocaleString("en-US", {
    maximumFractionDigits: digits
  });
}

function parseConditions(
  raw: string | null
): SignalConditionSnapshot[] {
  if (!raw) {
    return [];
  }

  try {
    const parsed = JSON.parse(raw) as unknown;

    return Array.isArray(parsed)
      ? (parsed as SignalConditionSnapshot[])
      : [];
  } catch {
    return [];
  }
}

function signalTriggerInterval(
  signal: MonitorSignalRecord,
  monitor: MonitorRecord
): string {
  try {
    const payload = JSON.parse(signal.payload ?? "{}") as {
      trigger_interval?: unknown;
    };

    if (
      typeof payload.trigger_interval === "string" &&
      payload.trigger_interval
    ) {
      return payload.trigger_interval;
    }
  } catch {
    // Fall back to the stored signal interval.
  }

  return signal.interval ?? monitor.interval;
}

function isRealtimeSignal(
  signal: MonitorSignalRecord
): boolean {
  try {
    const payload = JSON.parse(signal.payload ?? "{}") as {
      realtime?: unknown;
    };

    return payload.realtime === true;
  } catch {
    return false;
  }
}

export function buildMonitorMessage(
  signal: MonitorSignalRecord,
  monitor: MonitorRecord
): { title: string; description: string } {
  const triggerInterval = signalTriggerInterval(signal, monitor);
  const realtime = isRealtimeSignal(signal);
  const title = `[监控] ${signal.symbol} ${
    triggerInterval
  } ${signal.monitor_name ?? monitor.name} ${displayDirection(
    signal
  )}${realtime ? "（盘中）" : ""}`;

  const conditions = parseConditions(signal.conditions);

  const conditionLines =
    conditions.length > 0
      ? conditions.map((condition) => {
          const interval = condition.interval
            ? `[${condition.interval}] `
            : "";

          return `${interval}${condition.role === "filter" ? "过滤" : "触发"} · ${
            condition.summary ?? condition.kind ?? "--"
          }${condition.statusText ? `：${condition.statusText}` : ""}`;
        })
      : ["--"];

  const stopReference = conditions
    .flatMap((condition) => condition.display ?? [])
    .find(
      (item) =>
        item.label === "J钝化止损" &&
        item.value &&
        item.value !== "--"
    );

  const isStopHit =
    signal.event_type === "STOP_LOSS_HIT";
  const isManagement =
    signal.event_type === "TRADE_1R" ||
    signal.event_type === "TRADE_BREAKEVEN";

  const description = [
    `交易标的：${signal.symbol}`,
    `入场周期：${triggerInterval}`,
    `监控项：${signal.monitor_name ?? monitor.name}`,
    `方向：${displayDirection(signal)}`,
    `触发价格：${formatNumber(signal.price)}`,
    `触发时间：${formatTime(signal.created_at)}`,
    ...(realtime
      ? ["检测方式：盘中（K 线未收盘）"]
      : []),
    `数据源：${signal.source ?? monitor.source ?? "--"}`,
    ...(isStopHit
      ? [
          "事件：止损触发",
          `止损价：${formatNumber(signal.price)}`
        ]
      : []),
    ...(isManagement
      ? [
          `事件：${
            signal.event_type === "TRADE_1R"
              ? "达到 1R"
              : "回到入场价"
          }`
        ]
      : []),
    ...(stopReference
      ? [`止损参考：${stopReference.value}`]
      : []),
    ...conditionLines
  ].join("\n\n");

  return { title, description };
}

export interface PendingWechatEntry {
  signal: MonitorSignalRecord;
  monitor: MonitorRecord;
  queuedAt: number;
}

const pendingWechat: PendingWechatEntry[] = [];
const pendingMonitorIds = new Set<number>();
let wechatFlushTimer: NodeJS.Timeout | null = null;

export function isWechatCooldownActive(
  lastPushAt: number | null | undefined,
  now: number
): boolean {
  return (
    WECHAT_COOLDOWN_MS > 0 &&
    typeof lastPushAt === "number" &&
    Number.isFinite(lastPushAt) &&
    now - lastPushAt < WECHAT_COOLDOWN_MS
  );
}

function truncateByChars(text: string, max: number): string {
  const chars = Array.from(text);

  if (chars.length <= max) {
    return text;
  }

  return `${chars.slice(0, Math.max(0, max - 1)).join("")}…`;
}

/**
 * 多条信号合并成一条微信；单条时完全沿用原格式。
 */
export function buildMergedWechatMessage(
  entries: PendingWechatEntry[]
): { title: string; description: string } {
  if (entries.length === 1) {
    return buildMonitorMessage(
      entries[0].signal,
      entries[0].monitor
    );
  }

  const count = entries.length;
  const symbols = Array.from(
    new Set(entries.map((entry) => entry.signal.symbol))
  );
  const symbolText =
    symbols.slice(0, 2).join("/") +
    (symbols.length > 2 ? "等" : "");
  const title = truncateByChars(
    `[监控] ${count}条信号 ${symbolText}`,
    MAX_TITLE_CHARS
  );
  const timeText = formatTime(Date.now());
  const blocks = entries.map((entry, index) => {
    const message = buildMonitorMessage(
      entry.signal,
      entry.monitor
    );

    return `## ${index + 1}. ${message.title}\n\n${
      message.description
    }`;
  });

  let included = blocks.length;
  let description = `**${count} 条新信号** · ${timeText}\n\n${blocks.join(
    "\n\n---\n\n"
  )}`;

  while (
    Buffer.byteLength(description, "utf8") > MAX_DESP_BYTES &&
    included > 1
  ) {
    included -= 1;

    const remaining = count - included;
    description = `**${count} 条新信号** · ${timeText}\n\n${blocks
      .slice(0, included)
      .join("\n\n---\n\n")}\n\n_…还有 ${remaining} 条未展示_`;
  }

  return { title, description };
}

function enqueueWechatNotification(
  signal: MonitorSignalRecord,
  monitor: MonitorRecord
): void {
  pendingWechat.push({ signal, monitor, queuedAt: Date.now() });
  pendingMonitorIds.add(monitor.id);

  if (!wechatFlushTimer) {
    wechatFlushTimer = setTimeout(() => {
      void flushWechatNotifications();
    }, WECHAT_MERGE_WINDOW_MS);
  }
}

async function flushWechatNotifications(): Promise<void> {
  wechatFlushTimer = null;

  const batch = pendingWechat.splice(0, pendingWechat.length);
  pendingMonitorIds.clear();

  if (batch.length === 0) {
    return;
  }

  const message = buildMergedWechatMessage(batch);

  try {
    await sendWechatNotification(
      message.title,
      message.description
    );

    const sentAt = Date.now();

    for (const entry of batch) {
      updateSignalPush({
        id: entry.signal.id,
        pushState: "SENT",
        pushError: null,
        reason: null
      });
      updateMonitorWechatPushAt({
        id: entry.monitor.id,
        at: sentAt
      });
    }

    console.log(
      `[Worker] 通知已发送: ${message.title}（${batch.length} 条）`
    );
  } catch (error) {
    const text =
      error instanceof Error ? error.message : String(error);

    for (const entry of batch) {
      updateSignalPush({
        id: entry.signal.id,
        pushState: "FAILED",
        pushError: text.slice(0, 300),
        reason: "notification_failed"
      });
    }

    console.error(
      `[Worker] 通知失败（合并 ${batch.length} 条）:`,
      text
    );
  }
}

/**
 * 微信通知闸门：新鲜度 → 全局开关 → 监控项开关 → SendKey。
 */
export async function dispatchMonitorNotification(
  signal: MonitorSignalRecord,
  monitor: MonitorRecord,
  globalNotifyEnabled: boolean
): Promise<boolean> {
  if (signal.trigger_met !== 1) {
    return false;
  }

  if (
    signal.event_type === "STOP_LOSS_HIT" ||
    signal.event_type === "TRADE_1R" ||
    signal.event_type === "TRADE_BREAKEVEN"
  ) {
    updateSignalPush({
      id: signal.id,
      pushState: "SKIPPED",
      pushError: null,
      reason: "risk_notification_disabled"
    });
    return false;
  }

  if (
    !isSignalFresh(
      signal.event_time,
      signalTriggerInterval(signal, monitor)
    )
  ) {
    updateSignalPush({
      id: signal.id,
      pushState: "SKIPPED",
      pushError: null,
      reason: "stale_signal_suppressed"
    });
    return false;
  }

  if (!globalNotifyEnabled) {
    updateSignalPush({
      id: signal.id,
      pushState: "SKIPPED",
      pushError: null,
      reason: "global_notification_disabled"
    });
    return false;
  }

  if (monitor.wechat_enabled !== 1) {
    updateSignalPush({
      id: signal.id,
      pushState: "SKIPPED",
      pushError: null,
      reason: "monitor_notification_disabled"
    });
    return false;
  }

  if (!isServerchanConfigured()) {
    updateSignalPush({
      id: signal.id,
      pushState: "SKIPPED",
      pushError: null,
      reason: "serverchan_sendkey_missing"
    });
    return false;
  }

  const now = Date.now();
  const freshMonitor = getMonitorById(monitor.id);

  if (
    pendingMonitorIds.has(monitor.id) ||
    isWechatCooldownActive(
      freshMonitor?.last_wechat_push_at,
      now
    )
  ) {
    updateSignalPush({
      id: signal.id,
      pushState: "SKIPPED",
      pushError: null,
      reason: "wechat_cooldown"
    });

    return false;
  }

  enqueueWechatNotification(signal, monitor);

  console.log(
    `[Worker] 通知已入队: ${signal.symbol} ${monitor.name}（等待合并）`
  );

  return true;
}

export async function sendWechatNotification(
  title: string,
  description: string
): Promise<void> {
  if (!SENDKEY) {
    throw new Error("SERVERCHAN_SENDKEY is not configured");
  }

  const url = new URL(
    `https://sctapi.ftqq.com/${encodeURIComponent(SENDKEY)}.send`
  );

  const body = new URLSearchParams({
    title,
    desp: description
  }).toString();

  await new Promise<void>((resolve, reject) => {
    const request = https.request(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "Content-Length": Buffer.byteLength(body)
        },
        timeout: 15000
      },
      (response) => {
        let responseBody = "";

        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          responseBody += chunk;
        });
        response.on("end", () => {
          const statusCode = response.statusCode || 0;

          if (statusCode < 200 || statusCode >= 300) {
            reject(
              new Error(
                `Server酱 HTTP ${statusCode}: ${responseBody.slice(0, 500)}`
              )
            );
            return;
          }

          try {
            const result = JSON.parse(
              responseBody
            ) as ServerChanResponse;

            if (result.code !== 0) {
              reject(
                new Error(
                  `Server酱发送失败: ${
                    result.message ||
                    result.error ||
                    responseBody.slice(0, 300)
                  }`
                )
              );
              return;
            }

            resolve();
          } catch (error) {
            reject(
              error instanceof Error
                ? error
                : new Error("无法解析 Server酱响应")
            );
          }
        });
      }
    );

    request.on("timeout", () => {
      request.destroy(new Error("Server酱请求超时"));
    });

    request.on("error", reject);
    request.write(body);
    request.end();
  });
}
