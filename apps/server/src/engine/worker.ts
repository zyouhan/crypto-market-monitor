import type {
  ConditionRole,
  MonitorConditionRecord,
  MonitorRecord
} from "../db/types";
import { db } from "../db";
import {
  cancelStopWatchesForDirection,
  createStopWatch,
  getActiveStopWatches,
  getAllMonitorConditions,
  getMonitorById,
  getMonitorConditions,
  getEnabledMonitors,
  getSignalById,
  insertSignalIgnore,
  markStopWatchAlert,
  markStopWatchHit,
  updateConditionState,
  updateMonitorError,
  updateMonitorProgress,
  updateMonitorSnapshot,
  updateStopWatchProgress,
  type StopWatchRecord
} from "../db/monitor-repo";
import {
  getConditionDefinition,
  isConditionKind
} from "../conditions/registry";
import type {
  ConditionDefinition,
  ConditionRunResult
} from "../conditions/types";
import { getKlineLimit } from "../market/binance";
import { getMarketKlines } from "../market";
import type { MarketKlines } from "../market";
import { evaluateMonitorSignals } from "../monitors/evaluator";
import {
  buildReferenceTrends,
  parseReferenceIntervals
} from "../monitors/reference-trends";
import type {
  ConditionRuntime,
  MonitorSignalDraft
} from "../monitors/evaluator";
import type { Kline } from "../indicators/types";
import { getSetting } from "../db/repo";
import { getNextCloseTime } from "./time";
import { dispatchMonitorNotification } from "./notify";

const POLL_INTERVAL_MS = Math.max(
  Number(process.env.POLL_INTERVAL_MS) || 10000,
  5000
);

const rawClosePollInterval =
  process.env.CLOSE_POLL_INTERVAL_MS?.trim();

const configuredClosePollInterval = rawClosePollInterval
  ? Number(rawClosePollInterval)
  : NaN;

const CLOSE_POLL_INTERVAL_MS =
  Number.isFinite(configuredClosePollInterval) &&
  configuredClosePollInterval >= 250
    ? configuredClosePollInterval
    : 1000;

const SCAN_INTERVAL_MS = Math.min(
  POLL_INTERVAL_MS,
  CLOSE_POLL_INTERVAL_MS
);

const CLOSED_ONLY_CONDITION_KINDS = new Set<string>([
  "CANDLE_PATTERN",
  "SINGLE_CANDLE"
]);

const MAX_CONCURRENT_MONITORS = Math.min(
  Math.max(
    Math.floor(Number(process.env.MAX_CONCURRENT_SYMBOLS)) || 3,
    1
  ),
  10
);

const rawIntradayInterval =
  process.env.INTRADAY_INTERVAL_MS?.trim();

const configuredIntradayInterval =
  rawIntradayInterval ? Number(rawIntradayInterval) : NaN;

const INTRADAY_INTERVAL_MS =
  Number.isFinite(configuredIntradayInterval) &&
  configuredIntradayInterval >= 0
    ? configuredIntradayInterval
    : 60000;

export interface WorkerHealth {
  running: boolean;
  lastCycleAt: number | null;
  lastCycleDurationMs: number | null;
  lastDueMonitors: number | null;
  lastTotalMonitors: number | null;
  lastError: string | null;
  pending: number;
}

const health: WorkerHealth = {
  running: false,
  lastCycleAt: null,
  lastCycleDurationMs: null,
  lastDueMonitors: null,
  lastTotalMonitors: null,
  lastError: null,
  pending: 0
};

export function getWorkerHealth(): WorkerHealth {
  return {
    ...health,
    pending: pendingMonitorIds.size
  };
}

const pendingMonitorIds = new Set<number>();

export function getPendingMonitorIds(): number[] {
  return Array.from(pendingMonitorIds);
}

let timer: ReturnType<typeof setInterval> | null = null;
let isRunning = false;
let isStopped = false;
let refreshPromise: Promise<void> | null = null;

function parseJsonObject(
  value: string | null
): Record<string, unknown> {
  if (!value) {
    return {};
  }

  try {
    const parsed = JSON.parse(value) as unknown;

    return typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function conditionInterval(
  condition: MonitorConditionRecord,
  monitor: MonitorRecord
): string {
  return condition.interval || monitor.interval;
}

function isClosedOnlyCondition(
  condition: MonitorConditionRecord
): boolean {
  return CLOSED_ONLY_CONDITION_KINDS.has(condition.kind);
}

function isMonitorDue(
  monitor: MonitorRecord,
  now: number,
  closedOnly = false
): boolean {
  if (monitor.last_processed_close_time === 0) {
    return true;
  }

  if (
    now >=
    getNextCloseTime(
      monitor.last_processed_close_time,
      monitor.interval
    )
  ) {
    return true;
  }

  if (closedOnly) {
    return false;
  }

  if (
    INTRADAY_INTERVAL_MS > 0 &&
    monitor.interval !== "1m"
  ) {
    return (
      now - (monitor.last_attempt_at ?? 0) >=
      INTRADAY_INTERVAL_MS
    );
  }

  return false;
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  handler: (item: T) => Promise<void>
): Promise<void> {
  let nextIndex = 0;

  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (!isStopped) {
        const index = nextIndex;
        nextIndex += 1;

        if (index >= items.length) {
          return;
        }

        await handler(items[index]);
      }
    }
  );

  await Promise.all(workers);
}

function buildSnapshot(
  runtimes: ConditionRuntime[],
  marketByInterval: Map<string, MarketKlines>,
  price: number | null,
  referenceTrends: unknown
): string {
  return JSON.stringify({
    price,
    reference_trends: referenceTrends,
    conditions: runtimes.map((runtime) => {
      const market = marketByInterval.get(runtime.interval);

      return {
        kind: runtime.kind,
        role: runtime.role,
        logic: runtime.logic,
        interval: runtime.interval,
        summary: runtime.definition.summarize(runtime.params),
        statusText: runtime.result.statusText,
        display: runtime.result.latest?.display ?? [],
        time: runtime.result.latest?.time ?? null,
        source: market?.source ?? null
      };
    }),
    updatedAt: Date.now()
  });
}

function combineSource(
  marketByInterval: Map<string, MarketKlines>
): { source: string | null; note: string | null } {
  const sources = new Set<string>();
  const warnings = new Set<string>();

  for (const market of marketByInterval.values()) {
    sources.add(market.source);

    for (const warning of market.warnings) {
      warnings.add(warning);
    }
  }

  if (sources.size === 0) {
    return { source: null, note: null };
  }

  return {
    source:
      sources.size === 1
        ? (Array.from(sources)[0] as string)
        : "MIXED",
    note:
      warnings.size > 0
        ? Array.from(warnings).join("；").slice(0, 800)
        : null
  };
}

function toSignalRecord(
  monitor: MonitorRecord,
  draft: MonitorSignalDraft,
  referenceTrends: string | null
) {
  return {
    monitor_id: monitor.id,
    monitor_name: monitor.name,
    preset_id: monitor.preset_id ?? null,
    preset_name: monitor.preset_name ?? null,
    track_stats: monitor.track_stats ?? 0,
    stats_deleted: 0,
    reference_trends: referenceTrends,
    symbol: monitor.symbol,
    interval: draft.interval ?? monitor.interval,
    kind: "MONITOR",
    event_type: draft.eventType,
    direction: draft.direction,
    price: draft.price,
    event_time: draft.eventTime,
    candle_time: draft.eventTime,
    primary_condition: draft.primaryCondition,
    conditions: JSON.stringify(draft.conditions),
    source: null,
    threshold: draft.threshold,
    price_diff: null,
    ema_diff: null,
    trigger_met: 1,
    push_state: "PENDING" as const,
    reason: null,
    payload: JSON.stringify({
      ...draft.payload,
      stopPrice: draft.stopPrice
    }),
    created_at: Date.now()
  };
}

export function findStopHit(
  watch: StopWatchRecord,
  newKlines: Kline[]
): Kline | null {
  for (const kline of newKlines) {
    if (kline.closeTime <= watch.entry_time) {
      continue;
    }

    if (
      watch.direction === "BULL" &&
      kline.low <= watch.stop_price
    ) {
      return kline;
    }

    if (
      watch.direction === "BEAR" &&
      kline.high >= watch.stop_price
    ) {
      return kline;
    }
  }

  return null;
}

export function stopProgress(
  watch: StopWatchRecord,
  klines: Kline[]
): {
  maxPrice: number | null;
  minPrice: number | null;
  maxFavorableR: number;
  maxAdverseR: number;
  lastCheckedTime: number | null;
} {
  const risk = Math.abs(watch.entry_price - watch.stop_price);
  let maxPrice = watch.max_price;
  let minPrice = watch.min_price;
  let maxFavorableR = watch.max_favorable_r;
  let maxAdverseR = watch.max_adverse_r;
  let lastCheckedTime = watch.last_checked_time;

  for (const kline of klines) {
    if (kline.closeTime <= watch.entry_time) {
      continue;
    }

    maxPrice =
      maxPrice === null
        ? kline.high
        : Math.max(maxPrice, kline.high);
    minPrice =
      minPrice === null
        ? kline.low
        : Math.min(minPrice, kline.low);
    lastCheckedTime = kline.closeTime;

    if (risk <= 0) {
      continue;
    }

    const favorableR =
      watch.direction === "BULL"
        ? (kline.high - watch.entry_price) / risk
        : (watch.entry_price - kline.low) / risk;
    const adverseR =
      watch.direction === "BULL"
        ? (watch.entry_price - kline.low) / risk
        : (kline.high - watch.entry_price) / risk;

    maxFavorableR = Math.max(maxFavorableR, favorableR);
    maxAdverseR = Math.max(maxAdverseR, adverseR);
  }

  return {
    maxPrice,
    minPrice,
    maxFavorableR,
    maxAdverseR,
    lastCheckedTime
  };
}

function stopHitRecord(
  monitor: MonitorRecord,
  watch: StopWatchRecord,
  hitKline: Kline,
  source: string | null
) {
  return {
    monitor_id: monitor.id,
    monitor_name: monitor.name,
    preset_id: monitor.preset_id ?? null,
    preset_name: monitor.preset_name ?? null,
    track_stats: monitor.track_stats ?? 0,
    stats_deleted: 0,
    reference_trends: null,
    symbol: monitor.symbol,
    interval: monitor.interval,
    kind: "RISK",
    event_type: "STOP_LOSS_HIT" as const,
    direction: watch.direction,
    price: watch.stop_price,
    event_time: hitKline.closeTime,
    candle_time: hitKline.closeTime,
    primary_condition: "RISK",
    conditions: JSON.stringify([]),
    source,
    threshold: watch.stop_price,
    price_diff: null,
    ema_diff: null,
    trigger_met: 1,
    push_state: "PENDING" as const,
    reason: null,
    payload: JSON.stringify({
      entrySignalId: watch.signal_id,
      entryPrice: watch.entry_price,
      stopPrice: watch.stop_price,
      hitPrice: watch.stop_price,
      hitHigh: hitKline.high,
      hitLow: hitKline.low
    }),
    created_at: Date.now()
  };
}

function managementSignalRecord(
  monitor: MonitorRecord,
  watch: StopWatchRecord,
  eventType: "TRADE_1R" | "TRADE_BREAKEVEN",
  price: number,
  eventTime: number,
  source: string | null
) {
  return {
    monitor_id: monitor.id,
    monitor_name: monitor.name,
    preset_id: monitor.preset_id ?? null,
    preset_name: monitor.preset_name ?? null,
    track_stats: monitor.track_stats ?? 0,
    stats_deleted: 0,
    reference_trends: null,
    symbol: monitor.symbol,
    interval: monitor.interval,
    kind: "MANAGEMENT",
    event_type: eventType,
    direction: watch.direction,
    price,
    event_time: eventTime,
    candle_time: eventTime,
    primary_condition: "RISK",
    conditions: JSON.stringify([]),
    source,
    threshold: watch.stop_price,
    price_diff: null,
    ema_diff: null,
    trigger_met: 1,
    push_state: "PENDING" as const,
    reason: null,
    payload: JSON.stringify({
      entrySignalId: watch.signal_id,
      entryPrice: watch.entry_price,
      stopPrice: watch.stop_price,
      maxFavorableR: watch.max_favorable_r
    }),
    created_at: Date.now()
  };
}

async function runMonitor(
  monitor: MonitorRecord,
  cache: Map<string, Promise<MarketKlines>>,
  globalNotifyEnabled: boolean
): Promise<void> {
  const conditions = getMonitorConditions(monitor.id);

  if (conditions.length === 0) {
    throw new Error("监控项没有配置条件");
  }

  if (!conditions.some((condition) => condition.role === "trigger")) {
    throw new Error("监控项至少需要一个触发条件");
  }

  const intervals = new Set<string>([monitor.interval]);

  for (const condition of conditions) {
    intervals.add(conditionInterval(condition, monitor));
  }

  let referenceIntervals: ReturnType<
    typeof parseReferenceIntervals
  > = [];

  try {
    referenceIntervals = parseReferenceIntervals(
      JSON.parse(monitor.reference_intervals || "[]")
    );
  } catch {
    referenceIntervals = [];
  }

  for (const interval of referenceIntervals) {
    intervals.add(interval);
  }

  const marketByInterval = new Map<string, MarketKlines>();

  try {
    await Promise.all(
      Array.from(intervals).map(async (interval) => {
        const key = `${monitor.symbol}|${interval}`;
        let promise = cache.get(key);

        if (!promise) {
          promise = getMarketKlines(
            monitor.symbol,
            interval,
            getKlineLimit(),
            { includeUnclosed: INTRADAY_INTERVAL_MS > 0 }
          );
          cache.set(key, promise);
        }

        marketByInterval.set(interval, await promise);
      })
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : String(error);

    throw new Error(
      `[${monitor.symbol} ${monitor.interval}] 行情获取失败: ${message}`
    );
  }

  const now = Date.now();
  const closedMarketByInterval = new Map<string, MarketKlines>();
  let partialBase: Kline | null = null;

  for (const [interval, market] of marketByInterval) {
    const closed = market.klines.filter(
      (kline) => kline.closeTime <= now
    );
    closedMarketByInterval.set(interval, {
      ...market,
      klines: closed
    });

    if (interval === monitor.interval) {
      partialBase =
        market.klines
          .filter((kline) => kline.closeTime > now)
          .at(-1) ?? null;
    }
  }

  const baseKlines =
    closedMarketByInterval.get(monitor.interval)?.klines ?? [];

  if (baseKlines.length === 0) {
    throw new Error("入场周期没有可用 K 线");
  }

  const warmup =
    monitor.last_processed_close_time === 0 ||
    conditions.some(
      (condition) =>
        condition.last_processed_close_time === 0 ||
        !condition.state
    );

  const runtimes: ConditionRuntime[] = [];
  const stateUpdates: Array<{
    condition: MonitorConditionRecord;
    result: ConditionRunResult;
    lastProcessedCloseTime: number;
  }> = [];

  for (const condition of conditions) {
    if (!isConditionKind(condition.kind)) {
      throw new Error(`未知条件类型: ${condition.kind}`);
    }

    const definition = getConditionDefinition(condition.kind);
    const interval = conditionInterval(condition, monitor);
    const klines =
      closedMarketByInterval.get(interval)?.klines ?? [];

    if (klines.length === 0) {
      throw new Error(`条件周期 ${interval} 没有可用 K 线`);
    }

    const params = definition.normalizeParams(
      parseJsonObject(condition.params),
      getKlineLimit()
    );

    const newKlines = warmup
      ? []
      : klines.filter(
          (kline) =>
            kline.closeTime > condition.last_processed_close_time
        );

    const result = definition.run({
      state: parseJsonObject(condition.state),
      params,
      klines,
      newKlines,
      warmup
    });

    runtimes.push({
      id: condition.id,
      kind: condition.kind,
      role: condition.role as ConditionRole,
      logic: condition.logic ?? "AND",
      interval,
      params,
      definition,
      result
    });

    stateUpdates.push({
      condition,
      result,
      lastProcessedCloseTime: warmup
        ? (klines[klines.length - 2]?.closeTime ??
          condition.last_processed_close_time)
        : (klines[klines.length - 1]?.closeTime ??
          condition.last_processed_close_time)
    });
  }

  const latestBase = baseKlines[baseKlines.length - 1];
  const { source, note } = combineSource(
    closedMarketByInterval
  );
  const referenceKlines = new Map<string, Kline[]>();

  for (const [interval, market] of closedMarketByInterval) {
    referenceKlines.set(interval, market.klines);
  }

  const currentReferenceTrends =
    referenceIntervals.length > 0
      ? buildReferenceTrends(
          referenceIntervals,
          referenceKlines,
          latestBase.closeTime
        )
      : null;
  const snapshot = buildSnapshot(
    runtimes,
    closedMarketByInterval,
    latestBase.close,
    currentReferenceTrends
  );
  const successAt = Date.now();

  async function runIntradayPass(): Promise<void> {
    const partial = partialBase;

    if (
      INTRADAY_INTERVAL_MS <= 0 ||
      monitor.interval === "1m" ||
      !partial ||
      conditions.some(isClosedOnlyCondition)
    ) {
      return;
    }

    try {
      const baseClosed =
        closedMarketByInterval.get(monitor.interval)?.klines ??
        [];
      const stateByCondition = new Map<
        number,
        Record<string, unknown>
      >();

      for (const update of stateUpdates) {
        stateByCondition.set(
          update.condition.id,
          update.result.state
        );
      }

      const intradayRuntimes: ConditionRuntime[] = [];

      for (const condition of conditions) {
        const closedRuntime = runtimes.find(
          (runtime) => runtime.id === condition.id
        );

        if (!closedRuntime) {
          continue;
        }

        if (
          conditionInterval(condition, monitor) !==
          monitor.interval
        ) {
          intradayRuntimes.push(closedRuntime);
          continue;
        }

        const state =
          stateByCondition.get(condition.id) ??
          parseJsonObject(condition.state);
        const result = closedRuntime.definition.run({
          state: { ...state },
          params: closedRuntime.params,
          klines: [...baseClosed, partial],
          newKlines: [partial],
          warmup: false
        });

        intradayRuntimes.push({
          ...closedRuntime,
          result
        });
      }

      const drafts = evaluateMonitorSignals({
        monitor,
        runtimes: intradayRuntimes,
        newBaseKlines: [partial],
        source
      }).filter(
        (draft) => draft.eventTime === partial.closeTime
      );
      const detectedAt = Date.now();
      const insertedIds: number[] = [];
      const intradaySnapshot = buildSnapshot(
        intradayRuntimes,
        closedMarketByInterval,
        partial.close,
        currentReferenceTrends
      );

      const transaction = db.transaction(() => {
        for (const draft of drafts) {
          const referenceTrends =
            referenceIntervals.length > 0
              ? JSON.stringify(
                  buildReferenceTrends(
                    referenceIntervals,
                    referenceKlines,
                    draft.eventTime
                  )
                )
              : null;
          const record = toSignalRecord(
            monitor,
            draft,
            referenceTrends
          );

          const inserted = insertSignalIgnore({
            ...record,
            event_time: detectedAt,
            candle_time: partial.closeTime,
            payload: JSON.stringify({
              ...draft.payload,
              stopPrice: draft.stopPrice,
              realtime: true,
              detected_at: detectedAt,
              candle_close_time: partial.closeTime
            }),
            source
          });

          if (inserted === null) {
            continue;
          }

          insertedIds.push(inserted);

          if (
            draft.stopPrice !== null &&
            (draft.eventType === "ENTRY_LONG" ||
              draft.eventType === "ENTRY_SHORT")
          ) {
            cancelStopWatchesForDirection(
              monitor.id,
              draft.direction
            );
            createStopWatch({
              signalId: inserted,
              monitorId: monitor.id,
              interval: monitor.interval,
              direction: draft.direction,
              entryPrice: draft.price,
              entryTime: partial.closeTime,
              stopPrice: draft.stopPrice
            });
          }
        }

        updateMonitorSnapshot({
          id: monitor.id,
          lastPrice: partial.close,
          lastPriceTime: detectedAt,
          source,
          sourceNote: note,
          snapshot: intradaySnapshot,
          successAt: detectedAt
        });
      });

      transaction();

      for (const id of insertedIds) {
        const signal = getSignalById(id);

        if (signal) {
          await dispatchMonitorNotification(
            signal,
            monitor,
            globalNotifyEnabled
          );
        }
      }

      if (insertedIds.length > 0) {
        console.log(
          `[Worker] ${monitor.name} 盘中触发 ${insertedIds.length} 条`
        );
      }
    } catch (error) {
      console.error(
        `[Worker] ${monitor.name} 盘中检测失败:`,
        error
      );
    }
  }

  if (warmup) {
    const updateWarmup = () => {
      for (const update of stateUpdates) {
        updateConditionState({
          id: update.condition.id,
          state: JSON.stringify(update.result.state),
          lastProcessedCloseTime: update.lastProcessedCloseTime,
          updatedAt: successAt
        });
      }

      updateMonitorProgress({
        id: monitor.id,
        lastPrice: latestBase.close,
        lastPriceTime: latestBase.closeTime,
        lastProcessedCloseTime:
          baseKlines[baseKlines.length - 2]?.closeTime ??
          latestBase.closeTime,
        source,
        sourceNote: note,
        snapshot,
        successAt
      });
    };

    const transaction = db.transaction(updateWarmup);
    transaction();

    console.log(
      `[Worker] ${monitor.name} 预热完成: ${runtimes
        .map(
          (runtime) =>
            `${runtime.kind}@${runtime.interval}=${runtime.result.statusText}`
        )
        .join(", ")}`
    );

    return;
  }

  const newBaseKlines = baseKlines.filter(
    (kline) =>
      kline.closeTime > monitor.last_processed_close_time
  );

  if (newBaseKlines.length === 0) {
    const updateSnapshot = () => {
      for (const update of stateUpdates) {
        updateConditionState({
          id: update.condition.id,
          state: JSON.stringify(update.result.state),
          lastProcessedCloseTime: update.lastProcessedCloseTime,
          updatedAt: successAt
        });
      }

      updateMonitorSnapshot({
        id: monitor.id,
        lastPrice: latestBase.close,
        lastPriceTime: latestBase.closeTime,
        source,
        sourceNote: note,
        snapshot,
        successAt
      });
    };

    const transaction = db.transaction(updateSnapshot);
    transaction();

    await runIntradayPass();
    return;
  }

  const drafts = evaluateMonitorSignals({
    monitor,
    runtimes,
    newBaseKlines,
    source
  });

  const insertedIds: number[] = [];

  const transaction = db.transaction(() => {
    for (const update of stateUpdates) {
      updateConditionState({
        id: update.condition.id,
        state: JSON.stringify(update.result.state),
        lastProcessedCloseTime: update.lastProcessedCloseTime,
        updatedAt: successAt
      });
    }

    for (const draft of drafts) {
      const referenceTrends =
        referenceIntervals.length > 0
          ? JSON.stringify(
              buildReferenceTrends(
                referenceIntervals,
                referenceKlines,
                draft.eventTime
              )
            )
          : null;
      const record = toSignalRecord(
        monitor,
        draft,
        referenceTrends
      );

      const inserted = insertSignalIgnore({
        ...record,
        source
      });

      if (inserted !== null) {
        insertedIds.push(inserted);

        if (
          draft.stopPrice !== null &&
          (draft.eventType === "ENTRY_LONG" ||
            draft.eventType === "ENTRY_SHORT")
        ) {
          cancelStopWatchesForDirection(
            monitor.id,
            draft.direction
          );
          createStopWatch({
            signalId: inserted,
            monitorId: monitor.id,
            interval: monitor.interval,
            direction: draft.direction,
            entryPrice: draft.price,
            entryTime: draft.eventTime,
            stopPrice: draft.stopPrice
          });
        }
      }
    }

    updateMonitorProgress({
      id: monitor.id,
      lastPrice: latestBase.close,
      lastPriceTime: latestBase.closeTime,
      lastProcessedCloseTime: latestBase.closeTime,
      source,
      sourceNote: note,
      snapshot,
      successAt
    });
  });

  transaction();

  for (const id of insertedIds) {
    const signal = getSignalById(id);

    if (signal) {
      await dispatchMonitorNotification(
        signal,
        monitor,
        globalNotifyEnabled
      );
    }
  }

  const hitSignalIds: number[] = [];
  const managementSignalIds: number[] = [];
  const stopTransaction = db.transaction(() => {
    for (const watch of getActiveStopWatches(monitor.id)) {
      const hitKline = findStopHit(watch, newBaseKlines);
      const hitIndex = hitKline
        ? newBaseKlines.indexOf(hitKline)
        : -1;
      const progressKlines =
        hitIndex >= 0
          ? newBaseKlines.slice(0, hitIndex + 1)
          : newBaseKlines;
      const progress = stopProgress(watch, progressKlines);
      const lastChecked =
        [...progressKlines]
          .reverse()
          .find(
            (kline) => kline.closeTime > watch.entry_time
          ) ?? null;

      updateStopWatchProgress({
        id: watch.id,
        ...progress
      });

      if (lastChecked) {
        const maxFavorableR = progress.maxFavorableR;

        if (!watch.alerted_1r && maxFavorableR >= 1) {
          const inserted = insertSignalIgnore(
            managementSignalRecord(
              monitor,
              watch,
              "TRADE_1R",
              lastChecked.close,
              lastChecked.closeTime,
              source
            )
          );

          markStopWatchAlert({
            id: watch.id,
            oneR: true
          });

          if (inserted !== null) {
            managementSignalIds.push(inserted);
          }
        }

        const atEntry =
          watch.direction === "BULL"
            ? lastChecked.close <= watch.entry_price
            : lastChecked.close >= watch.entry_price;

        if (
          !watch.alerted_breakeven &&
          (watch.alerted_1r === 1 || maxFavorableR >= 1) &&
          atEntry
        ) {
          const inserted = insertSignalIgnore(
            managementSignalRecord(
              monitor,
              watch,
              "TRADE_BREAKEVEN",
              lastChecked.close,
              lastChecked.closeTime,
              source
            )
          );

          markStopWatchAlert({
            id: watch.id,
            breakeven: true
          });

          if (inserted !== null) {
            managementSignalIds.push(inserted);
          }
        }
      }

      if (!hitKline) {
        continue;
      }

      const inserted = insertSignalIgnore(
        stopHitRecord(monitor, watch, hitKline, source)
      );

      markStopWatchHit({
        id: watch.id,
        hitAt: hitKline.closeTime,
        hitPrice: watch.stop_price,
        hitSignalId: inserted ?? 0
      });

      if (inserted !== null) {
        hitSignalIds.push(inserted);
      }
    }
  });

  stopTransaction();

  for (const id of hitSignalIds) {
    const signal = getSignalById(id);

    if (signal) {
      await dispatchMonitorNotification(
        signal,
        monitor,
        globalNotifyEnabled
      );
    }
  }

  for (const id of managementSignalIds) {
    const signal = getSignalById(id);

    if (signal) {
      await dispatchMonitorNotification(
        signal,
        monitor,
        globalNotifyEnabled
      );
    }
  }

  await runIntradayPass();
}

async function runMonitorCycle(forceIds?: number[]): Promise<void> {
  if (isRunning || isStopped) {
    return;
  }

  isRunning = true;
  health.running = true;

  const startedAt = Date.now();

  try {
    const globalMonitorEnabled =
      getSetting("global_monitor_enabled") !== "false";

    if (
      !globalMonitorEnabled &&
      (!forceIds || forceIds.length === 0)
    ) {
      health.lastDueMonitors = 0;
      health.lastError = null;
      return;
    }

    const monitors =
      forceIds && forceIds.length > 0
        ? forceIds
            .map((id) => getMonitorById(id))
            .filter((monitor): monitor is MonitorRecord => Boolean(monitor))
        : getEnabledMonitors();

    const now = Date.now();
    const closedOnlyMonitorIds = new Set<number>();

    for (const condition of getAllMonitorConditions()) {
      if (isClosedOnlyCondition(condition)) {
        closedOnlyMonitorIds.add(condition.monitor_id);
      }
    }

    const dueMonitors =
      forceIds && forceIds.length > 0
        ? monitors
        : monitors.filter((monitor) =>
            isMonitorDue(
              monitor,
              now,
              closedOnlyMonitorIds.has(monitor.id)
            )
          );

    health.lastTotalMonitors = monitors.length;
    health.lastDueMonitors = dueMonitors.length;

    const globalNotifyEnabled =
      getSetting("global_wechat_enabled") === "true";

    let cycleError: string | null = null;
    const cache = new Map<string, Promise<MarketKlines>>();

    await runWithConcurrency(
      dueMonitors,
      MAX_CONCURRENT_MONITORS,
      async (monitor) => {
        try {
          await runMonitor(monitor, cache, globalNotifyEnabled);
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);

          updateMonitorError({
            id: monitor.id,
            message,
            at: Date.now()
          });

          cycleError = `${monitor.name}: ${message}`;
          health.lastError = cycleError;

          console.error(
            `[Worker] ${monitor.name} 监控失败:`,
            message
          );
        }
      }
    );

    if (dueMonitors.length > 0 && cycleError === null) {
      health.lastError = null;
    }
  } catch (error) {
    health.lastError =
      error instanceof Error ? error.message : String(error);

    console.error("[Worker] 监控周期执行失败:", error);
  } finally {
    isRunning = false;
    health.running = false;
    health.lastCycleAt = Date.now();
    health.lastCycleDurationMs = Date.now() - startedAt;

    for (const id of forceIds ?? []) {
      pendingMonitorIds.delete(id);
    }

    health.pending = pendingMonitorIds.size;
  }
}

/**
 * 单项立即请求。返回 false 表示监控项不存在或 Worker 已停止。
 */
export function requestMonitorRefresh(id: number): boolean {
  if (isStopped) {
    return false;
  }

  const monitor = getMonitorById(id);

  if (!monitor) {
    return false;
  }

  pendingMonitorIds.add(id);
  health.pending = pendingMonitorIds.size;

  if (!refreshPromise) {
    refreshPromise = (async () => {
      while (pendingMonitorIds.size > 0 && !isStopped) {
        while (isRunning && !isStopped) {
          await new Promise((resolve) => setTimeout(resolve, 200));
        }

        const ids = Array.from(pendingMonitorIds);
        pendingMonitorIds.clear();

        await runMonitorCycle(ids);
      }
    })()
      .catch((error) => {
        health.lastError =
          error instanceof Error ? error.message : String(error);
        console.error("[Worker] 手动刷新失败:", error);
      })
      .finally(() => {
        refreshPromise = null;
        pendingMonitorIds.clear();
        health.pending = 0;
      });
  }

  return true;
}

export function startWorker(): void {
  if (timer) {
    return;
  }

  isStopped = false;

  console.log(
    `[Worker] 启动，扫描间隔 ${SCAN_INTERVAL_MS}ms（收盘快检 ${CLOSE_POLL_INTERVAL_MS}ms），盘中间隔 ${
      INTRADAY_INTERVAL_MS > 0
        ? `${INTRADAY_INTERVAL_MS}ms`
        : "关闭"
    }，并发 ${MAX_CONCURRENT_MONITORS}`
  );

  void runMonitorCycle();

  timer = setInterval(() => {
    void runMonitorCycle();
  }, SCAN_INTERVAL_MS);
}

export function stopWorker(): void {
  isStopped = true;

  if (timer) {
    clearInterval(timer);
    timer = null;
  }

  console.log("[Worker] 已停止");
}
