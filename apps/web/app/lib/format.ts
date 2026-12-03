import type { SignalItem } from "../types";

export function formatPrice(
  value: number | null | undefined
): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "--";
  }

  return value.toLocaleString("en-US", {
    maximumFractionDigits: 8
  });
}

export function formatFixed(
  value: number | null | undefined,
  digits = 2
): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "--";
  }

  return value.toFixed(digits);
}

export function formatTime(
  value: number | null | undefined
): string {
  if (!value) {
    return "--";
  }

  return new Date(value).toLocaleString("zh-CN", {
    hour12: false
  });
}

export function isRealtimeSignal(
  payload: Record<string, unknown> | null | undefined
): boolean {
  return payload?.realtime === true;
}

export function crossName(
  type: string | null | undefined
): string {
  if (type === "GOLDEN") {
    return "金叉";
  }

  if (type === "DEATH") {
    return "死叉";
  }

  return "暂无交叉";
}

export function trendLabel(status: string | undefined): string {
  if (status === "BULL_WAITING") {
    return "看涨等待";
  }

  if (status === "BEAR_WAITING") {
    return "看跌等待";
  }

  return "中性";
}

export function trendClass(status: string | undefined): string {
  if (status === "BULL_WAITING") {
    return "golden";
  }

  if (status === "BEAR_WAITING") {
    return "death";
  }

  return "unknown";
}

export function entryLabel(
  status: string | undefined,
  oversold: number,
  overbought: number
): string {
  if (status === "ARMED_LONG") {
    return `等待 J<${oversold} 做多`;
  }

  if (status === "ARMED_SHORT") {
    return `等待 J>${overbought} 做空`;
  }

  return "当前无入场方向";
}

export function jClass(
  value: number | null,
  oversold: number,
  overbought: number
): string {
  if (value === null) {
    return "";
  }

  if (value < oversold) {
    return "oversold";
  }

  if (value > overbought) {
    return "overbought";
  }

  return "";
}

export function kindLabel(kind: string): string {
  if (kind === "EMA_TREND") {
    return "EMA 趋势";
  }

  if (kind === "KDJ_ENTRY") {
    return "KDJ 入场";
  }

  if (kind === "KDJ_TIMING") {
    return "简易 J 值";
  }

  return kind;
}

export function eventTypeLabel(eventType: string): string {
  switch (eventType) {
    case "TREND_GOLDEN":
      return "金叉确认";
    case "TREND_DEATH":
      return "死叉确认";
    case "TREND_INVALIDATED":
      return "等待失效";
    case "ENTRY_LONG":
      return "做多入场";
    case "ENTRY_SHORT":
      return "做空入场";
    case "VOLUME_SPIKE":
      return "成交量放量";
    case "PRICE_LEVEL":
      return "到达价位";
    case "MACD_DEA_TURN":
      return "MACD DEA 拐头";
    case "LONG_ZONE_START":
      return "进入多头区间";
    case "LONG_ZONE_EXHAUST":
      return "多头区间衰竭";
    case "SHORT_ZONE_START":
      return "进入空头区间";
    case "SHORT_ZONE_EXHAUST":
      return "空头区间衰竭";
    case "DIF_ZERO_UP":
      return "DIF 上穿零轴";
    case "DIF_ZERO_DOWN":
      return "DIF 下穿零轴";
    case "KDJ_J_UP_K":
      return "J 上穿 K";
    case "KDJ_J_DOWN_K":
      return "J 下穿 K";
    case "CANDLE_TOP":
      return "K线见顶";
    case "CANDLE_BOTTOM":
      return "K线见底";
    case "STOP_LOSS_HIT":
      return "止损触发";
    case "ADX_TREND":
      return "ADX 趋势";
    case "EMA_FAST_TURN":
      return "EMA 快线拐头";
    case "TRADE_1R":
      return "达到 1R";
    case "TRADE_BREAKEVEN":
      return "回到入场价";
    default:
      return eventType;
  }
}

export function signalEventLabel(signal: {
  event_type: string;
  payload?: Record<string, unknown> | null;
  conditions?: Array<{
    kind?: string;
    display?: Array<{ label?: string; value?: string }>;
  }>;
}): string {  if (
    signal.event_type === "CANDLE_TOP" ||
    signal.event_type === "CANDLE_BOTTOM"
  ) {
    let pattern =
      typeof signal.payload?.pattern_label === "string"
        ? signal.payload.pattern_label
        : "";

    if (!pattern) {
      const candleCondition = signal.conditions?.find(
        (condition) =>
          condition.kind === "CANDLE_PATTERN" ||
          condition.kind === "SINGLE_CANDLE"
      );
      const displayValue = candleCondition?.display?.find(
        (item) => item.label === "形态"
      )?.value;

      if (displayValue?.includes("·")) {
        pattern = displayValue.split("·").slice(1).join("·").trim();
      }
    }

    const side =
      signal.event_type === "CANDLE_TOP" ? "见顶" : "见底";

    return pattern ? `[${side}] ${pattern}` : `[${side}] K线形态`;
  }

  return eventTypeLabel(signal.event_type);
}

export function signalIntervalLabel(signal: {
  interval?: string | null;
  payload?: Record<string, unknown> | null;
}): string {
  const triggerInterval = signal.payload?.trigger_interval;

  if (typeof triggerInterval === "string" && triggerInterval) {
    return triggerInterval;
  }

  return signal.interval ?? "--";
}

const INTERVAL_DURATION_MS: Record<string, number> = {
  "1m": 60 * 1000,
  "3m": 3 * 60 * 1000,
  "5m": 5 * 60 * 1000,
  "15m": 15 * 60 * 1000,
  "30m": 30 * 60 * 1000,
  "1h": 60 * 60 * 1000,
  "2h": 2 * 60 * 60 * 1000,
  "4h": 4 * 60 * 60 * 1000,
  "6h": 6 * 60 * 60 * 1000,
  "8h": 8 * 60 * 60 * 1000,
  "12h": 12 * 60 * 60 * 1000,
  "1d": 24 * 60 * 60 * 1000,
  "3d": 3 * 24 * 60 * 60 * 1000,
  "1w": 7 * 24 * 60 * 60 * 1000,
  "1M": 30 * 24 * 60 * 60 * 1000
};

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function clockText(ms: number): string {
  const date = new Date(ms);

  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function shortDateText(ms: number): string {
  const date = new Date(ms);

  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

interface CandleSignalShape {
  interval?: string | null;
  candle_time?: number | null;
  payload?: Record<string, unknown> | null;
  primary_condition?: string | null;
  conditions?: Array<{
    kind?: string;
    role?: string;
    interval?: string;
    time?: number | null;
  }>;
}

/**
 * 触发条件所在 K 线的收盘时刻。
 *
 * 信号的 candle_time 取的是「入场周期」那根 K 线的收盘，
 * 当触发条件使用更高级别（例如 5m 入场 + 15m 形态）时，两者不是同一根 K 线，
 * 这里优先用触发条件快照里的时间，保证区间对齐到该级别的固定 K 线。
 */
function resolveCandleCloseTime(
  signal: CandleSignalShape
): number | null {
  const interval = signalIntervalLabel(signal);
  const triggers = (signal.conditions ?? []).filter(
    (condition) =>
      condition.role === "trigger" &&
      condition.interval === interval &&
      typeof condition.time === "number" &&
      condition.time > 0
  );
  const primary =
    triggers.find(
      (condition) =>
        signal.primary_condition &&
        condition.kind === signal.primary_condition
    ) ?? triggers[0];

  if (primary && typeof primary.time === "number") {
    return primary.time;
  }

  return typeof signal.candle_time === "number" &&
    Number.isFinite(signal.candle_time)
    ? signal.candle_time
    : null;
}

/**
 * 把收盘时刻吸附到该级别固定的 K 线边界。
 *
 * 交易所的 K 线都是对齐的；只有取不到触发条件快照、退回入场周期收盘时才会出现偏移，
 * 吸附一次可以保证任何情况下都显示固定区间而不是滑动窗口。
 */
function alignCloseTime(
  closeTime: number,
  duration: number
): number {
  return Math.floor((closeTime + 1) / duration) * duration - 1;
}

/**
 * K 线区间的可读文本，例如 `12:00-13:00`。
 *
 * 收盘时刻换算成左闭右开的区间终点，这样 12:00-13:00 的 K 线显示 13:00 而不是 12:59。
 */
export function signalCandleRange(
  signal: CandleSignalShape
): string | null {
  const resolvedClose = resolveCandleCloseTime(signal);

  if (resolvedClose === null) {
    return null;
  }

  const label = signalIntervalLabel(signal);
  const duration = INTERVAL_DURATION_MS[label];

  if (!duration) {
    return null;
  }

  const closeTime =
    label === "1M"
      ? resolvedClose
      : alignCloseTime(resolvedClose, duration);

  const end = closeTime + 1;
  const start = end - duration;

  if (label === "1M") {
    const date = new Date(closeTime);

    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
  }

  if (duration >= 24 * 60 * 60 * 1000) {
    return shortDateText(start);
  }

  const sameDay =
    new Date(start).toDateString() ===
    new Date(end).toDateString();

  if (sameDay) {
    return `${clockText(start)}-${clockText(end)}`;
  }

  return `${clockText(start)}-${shortDateText(end)} ${clockText(
    end
  )}`;
}

export function signalCandleLabel(
  signal: CandleSignalShape
): string {
  const label = signalIntervalLabel(signal);
  const range = signalCandleRange(signal);

  return range ? `${label}(${range})` : label;
}

export function directionLabel(
  direction: string | null
): string {
  if (direction === "BULL") {
    return "看涨";
  }

  if (direction === "BEAR") {
    return "看跌";
  }

  return "--";
}

function reasonLabel(reason: string | null): string {
  switch (reason) {
    case "price_diff_not_exceeded":
      return "价格差未达阈值";
    case "ema_diff_not_exceeded":
      return "EMA 距离未达阈值";
    case "ema_reverse_deviation":
      return "EMA 反向偏离";
    case "stale_cross_suppressed":
    case "stale_signal_suppressed":
      return "过期抑制";
    case "global_notification_disabled":
      return "全局通知关闭";
    case "symbol_notification_disabled":
      return "标的通知关闭";
    case "strategy_notification_disabled":
      return "策略通知关闭";
    case "serverchan_sendkey_missing":
      return "未配置 SendKey";
    case "wechat_cooldown":
      return "微信冷却中（1 小时内已推送）";
    case "notification_failed":
      return "发送失败";
    default:
      return reason ?? "未发送";
  }
}

export function signalJValue(
  signal: SignalItem
): number | null {
  const value = signal.payload?.j;

  return typeof value === "number" && Number.isFinite(value)
    ? value
    : null;
}

/**
 * 需要在前端提示的触发性信号。
 * 风险类提醒（止损、1R、回到入场价）暂时不向前端推送。
 */
export function isAlertSignal(signal: {
  trigger_met: number;
  event_type: string;
}): boolean {
  if (signal.trigger_met !== 1) {
    return false;
  }

  return (
    signal.event_type === "TREND_GOLDEN" ||
    signal.event_type === "TREND_DEATH" ||
    signal.event_type === "ENTRY_LONG" ||
    signal.event_type === "ENTRY_SHORT" ||
    signal.event_type === "VOLUME_SPIKE" ||
    signal.event_type === "PRICE_LEVEL" ||
    signal.event_type === "MACD_DEA_TURN" ||
    signal.event_type === "LONG_ZONE_START" ||
    signal.event_type === "LONG_ZONE_EXHAUST" ||
    signal.event_type === "SHORT_ZONE_START" ||
    signal.event_type === "SHORT_ZONE_EXHAUST" ||
    signal.event_type === "DIF_ZERO_UP" ||
    signal.event_type === "DIF_ZERO_DOWN" ||
    signal.event_type === "KDJ_J_UP_K" ||
    signal.event_type === "KDJ_J_DOWN_K" ||
    signal.event_type === "CANDLE_TOP" ||
    signal.event_type === "CANDLE_BOTTOM" ||
    signal.event_type === "ADX_TREND" ||
    signal.event_type === "EMA_FAST_TURN"
  );
}

export function signalTone(
  signal: SignalItem
): "bull" | "bear" | "neutral" {
  if (signal.direction === "BULL") {
    return "bull";
  }

  if (signal.direction === "BEAR") {
    return "bear";
  }

  return "neutral";
}

export function pushStateLabel(signal: SignalItem): string {
  if (signal.trigger_met !== 1) {
    return "未触发";
  }

  if (signal.push_state === "SENT") {
    return "已发送";
  }

  if (signal.push_state === "FAILED") {
    return "发送失败";
  }

  if (signal.push_state === "PENDING") {
    return "待发送";
  }

  return reasonLabel(signal.reason);
}
