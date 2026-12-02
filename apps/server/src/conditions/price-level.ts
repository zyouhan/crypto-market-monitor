import type {
  ConditionDisplayItem,
  SignalDirection
} from "../db/types";
import type { Kline } from "../indicators/types";

import type {
  ConditionDefinition,
  ConditionPoint,
  ConditionRunInput,
  ConditionRunResult
} from "./types";

type LevelDirection = "up" | "down" | "both";

interface PriceLevelEntry {
  level: number;
  direction: LevelDirection;
}

interface LevelParams {
  levels: PriceLevelEntry[];
}

const MAX_LEVELS = 20;

const DEFAULT_LEVELS: PriceLevelEntry[] = [
  { level: 100, direction: "both" }
];

function readDirection(value: unknown): LevelDirection {
  return value === "up" || value === "down" ? value : "both";
}

function readEntry(value: unknown): PriceLevelEntry | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }

  const input = value as Record<string, unknown>;
  const level = Number(input.level ?? 0);

  if (!Number.isFinite(level) || level <= 0) {
    return null;
  }

  return { level, direction: readDirection(input.direction) };
}

/**
 * 兼容旧参数 `{ level, direction }`：没有 levels 数组时按单价位处理。
 */
function readParams(raw: unknown): LevelParams {
  const input =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>)
      : {};
  const candidates = Array.isArray(input.levels)
    ? input.levels
    : [input];
  const levels: PriceLevelEntry[] = [];
  const seen = new Set<string>();

  for (const candidate of candidates) {
    const entry = readEntry(candidate);

    if (!entry) {
      continue;
    }

    const key = `${entry.level}|${entry.direction}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    levels.push(entry);

    if (levels.length >= MAX_LEVELS) {
      break;
    }
  }

  if (levels.length === 0) {
    throw new Error("压力/支撑价位必须大于 0");
  }

  return { levels };
}

function formatLevel(level: number): string {
  return level.toLocaleString("en-US", {
    maximumFractionDigits: 8
  });
}

function directionLabel(direction: LevelDirection): string {
  if (direction === "up") {
    return "向上触及";
  }

  if (direction === "down") {
    return "向下触及";
  }

  return "上下触及";
}

function shortDirection(direction: LevelDirection): string {
  if (direction === "up") {
    return "向上";
  }

  if (direction === "down") {
    return "向下";
  }

  return "上下";
}

interface HitResult {
  entry: PriceLevelEntry;
  eventDirection: SignalDirection;
}

function display(
  params: LevelParams,
  hit: HitResult | null
): ConditionDisplayItem[] {
  const statusText = hit
    ? `${formatLevel(hit.entry.level)} ${
        hit.eventDirection === "BULL" ? "向上" : "向下"
      }触及`
    : "等待触及";

  return [
    {
      label: "价位",
      value: params.levels
        .map((entry) => formatLevel(entry.level))
        .join(" / ")
    },
    {
      label: "方向",
      value: params.levels
        .map(
          (entry) =>
            `${shortDirection(entry.direction)} ${formatLevel(
              entry.level
            )}`
        )
        .join(" / ")
    },
    {
      label: "状态",
      value: statusText,
      tone: hit
        ? hit.eventDirection === "BULL"
          ? "bull"
          : "bear"
        : "neutral"
    }
  ];
}

function buildPoint(
  klines: Kline[],
  index: number,
  params: LevelParams
): ConditionPoint | null {
  const kline = klines[index];

  if (!kline) {
    return null;
  }

  const previous = klines[index - 1];
  const previousClose = previous?.close ?? kline.open;
  const close = kline.close;

  let hit: HitResult | null = null;
  let activeDirection: SignalDirection | null = null;
  let activeLevel: number | null = null;

  for (const entry of params.levels) {
    if (!hit) {
      const upHit =
        (entry.direction === "up" ||
          entry.direction === "both") &&
        previousClose < entry.level &&
        kline.high >= entry.level;
      const downHit =
        (entry.direction === "down" ||
          entry.direction === "both") &&
        previousClose > entry.level &&
        kline.low <= entry.level;

      if (upHit) {
        hit = { entry, eventDirection: "BULL" };
      } else if (downHit) {
        hit = { entry, eventDirection: "BEAR" };
      }
    }

    if (activeDirection === null) {
      if (entry.direction === "up" && close >= entry.level) {
        activeDirection = "BULL";
        activeLevel = entry.level;
      } else if (
        entry.direction === "down" &&
        close <= entry.level
      ) {
        activeDirection = "BEAR";
        activeLevel = entry.level;
      } else if (entry.direction === "both") {
        activeDirection =
          close >= entry.level ? "BULL" : "BEAR";
        activeLevel = entry.level;
      }
    }
  }

  const primary = params.levels[0];

  return {
    time: kline.closeTime,
    eventType: hit ? "PRICE_LEVEL" : null,
    direction: hit ? hit.eventDirection : activeDirection,
    active: activeDirection !== null,
    threshold: hit ? hit.entry.level : activeLevel,
    payload: {
      levels: params.levels,
      level: hit?.entry.level ?? activeLevel ?? primary.level,
      direction: hit?.entry.direction ?? primary.direction,
      hitLevel: hit?.entry.level ?? null,
      previousClose,
      high: kline.high,
      low: kline.low,
      close
    },
    display: display(params, hit)
  };
}

function runLevel(
  input: ConditionRunInput
): ConditionRunResult {
  const params = readParams(input.params);
  const latest =
    input.klines.length > 0
      ? buildPoint(
          input.klines,
          input.klines.length - 1,
          params
        )
      : null;

  if (input.warmup) {
    return {
      state: {},
      points: new Map(),
      latest,
      statusText: latest?.display[2]?.value ?? "等待数据"
    };
  }

  const points = new Map<number, ConditionPoint>();
  const indexByTime = new Map<number, number>();

  input.klines.forEach((kline, index) => {
    indexByTime.set(kline.closeTime, index);
  });

  for (const kline of input.newKlines) {
    const index = indexByTime.get(kline.closeTime);

    if (index === undefined) {
      continue;
    }

    const point = buildPoint(input.klines, index, params);

    if (point) {
      points.set(kline.closeTime, point);
    }
  }

  return {
    state: {},
    points,
    latest,
    statusText: latest?.display[2]?.value ?? "等待数据"
  };
}

export const priceLevelDefinition: ConditionDefinition = {
  kind: "PRICE_LEVEL",
  label: "压力 / 支撑价",
  description:
    "价格向上或向下触及指定价位时触发；一条条件可配置多个价位，每个价位单独设置触及方向。",
  roles: ["trigger", "filter"],
  defaultRole: "trigger",
  summaryTemplate: "价位 {levels}",
  fields: [
    {
      key: "levels",
      label: "价位列表",
      type: "levels",
      defaultValue: DEFAULT_LEVELS.map((entry) => ({ ...entry })),
      help: "可添加多个价位（最多 20 个），每个价位单独设置触及方向；同一根 K 线只记录第一个命中的价位。"
    }
  ],
  normalizeParams(raw) {
    return { ...readParams(raw) };
  },
  summarize(params) {
    try {
      return readParams(params).levels
        .map(
          (entry) =>
            `${shortDirection(entry.direction)} ${formatLevel(
              entry.level
            )}`
        )
        .join(" / ");
    } catch {
      return "未配置价位";
    }
  },
  run: runLevel
};
