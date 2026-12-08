import type { ConditionDisplayItem } from "../db/types";
import { averageVolume, calculateATR } from "../indicators/atr";
import { calculateEMA } from "../indicators/ema";
import {
  SINGLE_CANDLE_PATTERNS,
  SINGLE_CANDLE_PATTERN_KEYS,
  detectSingleCandlePatterns,
  singleCandleMetrics,
  type SingleCandlePatternDefinition,
  type SingleCandleShapeParams
} from "../indicators/single-candle-patterns";
import type { Kline } from "../indicators/types";

import type {
  ConditionDefinition,
  ConditionPoint,
  ConditionRunInput,
  ConditionRunResult
} from "./types";

type NeutralSide = "auto" | "top" | "bottom";

interface SingleCandleParams extends SingleCandleShapeParams {
  patterns: string[];
  neutralSide: NeutralSide;
  minRangeAtr: number;
  minVolumeRatio: number;
  cooldownBars: number;
  trendFilter: boolean;
  requireColor: boolean;
  colorExceptionRatio: number;
}

const DEFAULT_SHAPE: SingleCandleShapeParams = {
  dojiBodyRatio: 0.1,
  longShadowRatio: 0.5,
  smallBodyRatio: 0.3,
  oppositeShadowRatio: 0.2,
  spinningShadowRatio: 0.2
};

const DEFAULT_PARAMS: Omit<SingleCandleParams, "patterns"> = {
  ...DEFAULT_SHAPE,
  neutralSide: "auto",
  minRangeAtr: 0,
  minVolumeRatio: 0,
  cooldownBars: 3,
  trendFilter: true,
  requireColor: true,
  colorExceptionRatio: 2
};

function numberParam(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  label: string
): number {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }

  const parsed = typeof value === "number" ? value : Number(value);

  if (
    !Number.isFinite(parsed) ||
    parsed < min ||
    parsed > max
  ) {
    throw new Error(`${label}必须在 ${min} 到 ${max} 之间`);
  }

  return parsed;
}

function readParams(raw: unknown): SingleCandleParams {
  const input =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>)
      : {};
  const selected = new Set<string>();

  if (Array.isArray(input.patterns)) {
    for (const value of input.patterns) {
      if (
        typeof value === "string" &&
        SINGLE_CANDLE_PATTERN_KEYS.includes(value)
      ) {
        selected.add(value);
      }
    }
  }

  if (selected.size === 0) {
    throw new Error("至少选择一种单根 K 线形态");
  }

  const cooldownBars = numberParam(
    input.cooldownBars,
    DEFAULT_PARAMS.cooldownBars,
    0,
    100,
    "冷却 K 线数"
  );

  if (!Number.isInteger(cooldownBars)) {
    throw new Error("冷却 K 线数必须是整数");
  }

  const neutralSide: NeutralSide =
    input.neutralSide === "top" || input.neutralSide === "bottom"
      ? input.neutralSide
      : "auto";

  return {
    patterns: Array.from(selected),
    dojiBodyRatio: numberParam(
      input.dojiBodyRatio,
      DEFAULT_PARAMS.dojiBodyRatio,
      0.01,
      0.5,
      "十字星实体/振幅上限"
    ),
    longShadowRatio: numberParam(
      input.longShadowRatio,
      DEFAULT_PARAMS.longShadowRatio,
      0.3,
      0.95,
      "长影线占振幅下限"
    ),
    smallBodyRatio: numberParam(
      input.smallBodyRatio,
      DEFAULT_PARAMS.smallBodyRatio,
      0.05,
      0.6,
      "小实体占振幅上限"
    ),
    oppositeShadowRatio: numberParam(
      input.oppositeShadowRatio,
      DEFAULT_PARAMS.oppositeShadowRatio,
      0,
      0.5,
      "反向影线占振幅上限"
    ),
    spinningShadowRatio: numberParam(
      input.spinningShadowRatio,
      DEFAULT_PARAMS.spinningShadowRatio,
      0.05,
      0.45,
      "纺锤线两侧影线下限"
    ),
    neutralSide,
    minRangeAtr: numberParam(
      input.minRangeAtr,
      DEFAULT_PARAMS.minRangeAtr,
      0,
      10,
      "最小振幅"
    ),
    minVolumeRatio: numberParam(
      input.minVolumeRatio,
      DEFAULT_PARAMS.minVolumeRatio,
      0,
      10,
      "最小量比"
    ),
    cooldownBars,
    requireColor:
      typeof input.requireColor === "boolean"
        ? input.requireColor
        : DEFAULT_PARAMS.requireColor,
    colorExceptionRatio: numberParam(
      input.colorExceptionRatio,
      DEFAULT_PARAMS.colorExceptionRatio,
      0,
      10,
      "颜色例外倍数"
    ),
    trendFilter:
      typeof input.trendFilter === "boolean"
        ? input.trendFilter
        : DEFAULT_PARAMS.trendFilter
  };
}

function shapeParams(
  params: SingleCandleParams
): SingleCandleShapeParams {
  return {
    dojiBodyRatio: params.dojiBodyRatio,
    longShadowRatio: params.longShadowRatio,
    smallBodyRatio: params.smallBodyRatio,
    oppositeShadowRatio: params.oppositeShadowRatio,
    spinningShadowRatio: params.spinningShadowRatio
  };
}

type ResolvedSide = "top" | "bottom";

interface ResolvedHit {
  pattern: SingleCandlePatternDefinition;
  side: ResolvedSide;
}

interface QualityMetrics {
  atr: number | null;
  rangeAtr: number | null;
  volumeRatio: number | null;
  trendOk: boolean;
  color: "bullish" | "bearish" | "neutral";
  colorExempt: boolean;
  colorBypassed: boolean;
}

interface ValidHit extends ResolvedHit {
  quality: QualityMetrics;
}

function resolveSide(
  pattern: SingleCandlePatternDefinition,
  klines: Kline[],
  index: number,
  params: SingleCandleParams,
  emaValues: Array<number | null>
): ResolvedSide | null {
  if (pattern.side !== "neutral") {
    return pattern.side;
  }

  if (params.neutralSide === "top") {
    return "top";
  }

  if (params.neutralSide === "bottom") {
    return "bottom";
  }

  const previous = klines[index - 1];
  const previousEma = emaValues[index - 1] ?? null;

  if (!previous || previousEma === null) {
    return null;
  }

  return previous.close >= previousEma ? "top" : "bottom";
}

function rawHitsAt(
  klines: Kline[],
  index: number,
  params: SingleCandleParams
): SingleCandlePatternDefinition[] {
  if (index < 1) {
    return [];
  }

  const kline = klines[index];
  const metrics = kline ? singleCandleMetrics(kline) : null;

  if (!metrics) {
    return [];
  }

  return detectSingleCandlePatterns(
    metrics,
    shapeParams(params)
  ).filter((pattern) => params.patterns.includes(pattern.key));
}

function resolvedHitsAt(
  klines: Kline[],
  index: number,
  params: SingleCandleParams,
  emaValues: Array<number | null>
): ResolvedHit[] {
  const hits: ResolvedHit[] = [];

  for (const pattern of rawHitsAt(klines, index, params)) {
    const side = resolveSide(
      pattern,
      klines,
      index,
      params,
      emaValues
    );

    if (side) {
      hits.push({ pattern, side });
    }
  }

  return hits;
}

function qualityMetrics(
  klines: Kline[],
  index: number,
  side: ResolvedSide,
  params: SingleCandleParams,
  atrValues: Array<number | null>,
  emaValues: Array<number | null>,
  options: { exemptColor?: boolean } = {}
): QualityMetrics | null {
  const kline = klines[index];
  const metrics = kline ? singleCandleMetrics(kline) : null;

  if (!kline || !metrics) {
    return null;
  }

  // 平盘（开盘=收盘）就是标准十字星，颜色中性，直接放行；
  // doji 形态本身也豁免颜色；其余形态默认要求见顶阴线、见底阳线。
  const flat = kline.close === kline.open;
  const color: QualityMetrics["color"] = flat
    ? "neutral"
    : kline.close > kline.open
      ? "bullish"
      : "bearish";
  const expected = side === "bottom" ? "bullish" : "bearish";
  const colorExempt = flat || options.exemptColor === true;
  let colorBypassed = false;

  if (
    params.requireColor &&
    !colorExempt &&
    color !== expected
  ) {
    const previousKline = klines[index - 1];
    const previousMetrics = previousKline
      ? singleCandleMetrics(previousKline)
      : null;
    const bypass =
      params.colorExceptionRatio > 0 &&
      previousMetrics !== null &&
      previousMetrics.range > 0 &&
      metrics.range >=
        previousMetrics.range * params.colorExceptionRatio;

    if (!bypass) {
      return null;
    }

    colorBypassed = true;
  }

  const atr = atrValues[index] ?? null;
  const rangeAtr =
    atr !== null && atr > 0 ? metrics.range / atr : null;

  if (
    params.minRangeAtr > 0 &&
    (rangeAtr === null || rangeAtr < params.minRangeAtr)
  ) {
    return null;
  }

  const average = averageVolume(klines, index, 20);
  const volumeRatio =
    average !== null && average > 0
      ? (kline.volume ?? 0) / average
      : null;

  if (
    params.minVolumeRatio > 0 &&
    (volumeRatio === null ||
      volumeRatio < params.minVolumeRatio)
  ) {
    return null;
  }

  const previous = klines[index - 1];
  const previousEma = emaValues[index - 1] ?? null;
  const trendOk =
    !params.trendFilter ||
    (previous !== undefined &&
      previousEma !== null &&
      (side === "top"
        ? previous.close > previousEma
        : previous.close < previousEma));

  if (!trendOk) {
    return null;
  }

  return {
    atr,
    rangeAtr,
    volumeRatio,
    trendOk,
    color,
    colorExempt,
    colorBypassed
  };
}

function validHitsAt(
  klines: Kline[],
  index: number,
  params: SingleCandleParams,
  atrValues: Array<number | null>,
  emaValues: Array<number | null>
): ValidHit[] {
  const hits: ValidHit[] = [];

  for (const hit of resolvedHitsAt(
    klines,
    index,
    params,
    emaValues
  )) {
    const quality = qualityMetrics(
      klines,
      index,
      hit.side,
      params,
      atrValues,
      emaValues,
      { exemptColor: hit.pattern.key === "doji" }
    );

    if (quality) {
      hits.push({ ...hit, quality });
    }
  }

  return hits;
}

function hasRecentSideSignal(
  klines: Kline[],
  index: number,
  side: ResolvedSide,
  params: SingleCandleParams,
  atrValues: Array<number | null>,
  emaValues: Array<number | null>
): boolean {
  if (params.cooldownBars <= 0) {
    return false;
  }

  const start = Math.max(1, index - params.cooldownBars);

  for (let i = start; i < index; i += 1) {
    if (
      validHitsAt(klines, i, params, atrValues, emaValues).some(
        (hit) => hit.side === side
      )
    ) {
      return true;
    }
  }

  return false;
}

function display(
  hits: ValidHit[],
  primary: ValidHit | null,
  kline: Kline
): ConditionDisplayItem[] {
  const metrics = singleCandleMetrics(kline);
  const rangeAtr = primary?.quality.rangeAtr;
  const volumeRatio = primary?.quality.volumeRatio;

  return [
    {
      label: "形态",
      value: primary
        ? `${primary.side === "top" ? "见顶" : "见底"} · ${primary.pattern.label}`
        : "未命中",
      tone:
        primary?.side === "top"
          ? "bear"
          : primary?.side === "bottom"
            ? "bull"
            : "neutral"
    },
    {
      label: "命中数量",
      value: String(hits.length)
    },
    {
      label: "形态列表",
      value:
        hits.length > 0
          ? hits.map((hit) => hit.pattern.label).join(" / ")
          : "--"
    },
    {
      label: "颜色",
      value: !primary
        ? "--"
        : `${
            primary.quality.color === "bullish"
              ? "阳"
              : primary.quality.color === "bearish"
                ? "阴"
                : "平"
          }${
            primary.quality.colorExempt
              ? "（十字星豁免）"
              : primary.quality.colorBypassed
                ? "（振幅例外）"
                : ""
          }`,
      tone:
        primary?.quality.color === "bullish"
          ? "bull"
          : primary?.quality.color === "bearish"
            ? "bear"
            : "neutral"
    },
    {
      label: "明细",
      value: metrics
        ? `实体 ${(metrics.bodyRatio * 100).toFixed(1)}% · 上影 ${(metrics.upperRatio * 100).toFixed(1)}% · 下影 ${(metrics.lowerRatio * 100).toFixed(1)}% · 振幅 ${
            typeof rangeAtr === "number"
              ? rangeAtr.toFixed(2)
              : "--"
          } ATR · 量比 ${
            typeof volumeRatio === "number"
              ? volumeRatio.toFixed(2)
              : "--"
          }`
        : "--"
    }
  ];
}

function buildPoint(
  kline: Kline,
  hits: ValidHit[]
): ConditionPoint {
  const sorted = [...hits].sort(
    (left, right) =>
      right.pattern.priority - left.pattern.priority
  );
  const primary = sorted[0] ?? null;
  const metrics = singleCandleMetrics(kline);
  const eventType = primary
    ? primary.side === "top"
      ? "CANDLE_TOP"
      : "CANDLE_BOTTOM"
    : null;

  return {
    time: kline.closeTime,
    eventType,
    direction:
      primary?.side === "top"
        ? "BEAR"
        : primary?.side === "bottom"
          ? "BULL"
          : null,
    active: sorted.length > 0,
    threshold: null,
    payload: {
      close: kline.close,
      side: primary?.side ?? null,
      pattern: primary?.pattern.key ?? null,
      pattern_label: primary?.pattern.label ?? null,
      patterns: sorted.map((hit) => ({
        key: hit.pattern.key,
        label: hit.pattern.label,
        side: hit.side
      })),
      body_ratio: metrics?.bodyRatio ?? null,
      upper_ratio: metrics?.upperRatio ?? null,
      lower_ratio: metrics?.lowerRatio ?? null,
      color: primary?.quality.color ?? null,
      color_exempt: primary?.quality.colorExempt ?? null,
      color_bypassed: primary?.quality.colorBypassed ?? null,
      range_atr: primary?.quality.rangeAtr ?? null,
      volume_ratio: primary?.quality.volumeRatio ?? null,
      trend_ok: primary?.quality.trendOk ?? null
    },
    display: display(sorted, primary, kline)
  };
}

function runSingleCandle(
  input: ConditionRunInput
): ConditionRunResult {
  const params = readParams(input.params);
  const atrValues = calculateATR(input.klines, 14);
  const emaValues = calculateEMA(
    input.klines.map((kline) => kline.close),
    20
  );
  const points = new Map<number, ConditionPoint>();

  if (!input.warmup) {
    for (const kline of input.newKlines) {
      const index = input.klines.findIndex(
        (item) => item.closeTime === kline.closeTime
      );

      if (index < 1) {
        continue;
      }

      const hits = validHitsAt(
        input.klines,
        index,
        params,
        atrValues,
        emaValues
      );

      if (hits.length === 0) {
        continue;
      }

      const primary = [...hits].sort(
        (left, right) =>
          right.pattern.priority - left.pattern.priority
      )[0];

      if (
        hasRecentSideSignal(
          input.klines,
          index,
          primary.side,
          params,
          atrValues,
          emaValues
        )
      ) {
        continue;
      }

      points.set(kline.closeTime, buildPoint(kline, hits));
    }
  }

  const lastIndex = input.klines.length - 1;
  const latestHits =
    lastIndex >= 0
      ? validHitsAt(
          input.klines,
          lastIndex,
          params,
          atrValues,
          emaValues
        )
      : [];
  const latest =
    lastIndex >= 0
      ? buildPoint(input.klines[lastIndex], latestHits)
      : null;

  return {
    state: {},
    points,
    latest,
    statusText: latest
      ? latest.display[0]?.value ?? "未命中"
      : "K线数据不足"
  };
}

export const singleCandleDefinition: ConditionDefinition = {
  kind: "SINGLE_CANDLE",
  label: "单根K线形态",
  description:
    "识别十字星、长上影线、长下影线、锤子线、流星线、纺锤线等单根 K 线形态；只在收盘 K 线上计算。见顶默认要求阴线、见底默认要求阳线，平盘与十字星豁免。",
  roles: ["trigger"],
  defaultRole: "trigger",
  summaryTemplate: "单根K线 · {patterns}",
  fields: [
    {
      key: "patterns",
      label: "监控形态",
      type: "multiselect",
      defaultValue: [...SINGLE_CANDLE_PATTERN_KEYS],
      options: SINGLE_CANDLE_PATTERNS.map((pattern) => ({
        value: pattern.key,
        label: `单根 · ${pattern.label}`
      }))
    },
    {
      key: "dojiBodyRatio",
      label: "十字星实体/振幅上限",
      type: "number",
      min: 0.01,
      max: 0.5,
      step: 0.01,
      defaultValue: DEFAULT_PARAMS.dojiBodyRatio,
      help: "实体占整根 K 线振幅的比例不超过该值"
    },
    {
      key: "longShadowRatio",
      label: "长影线占振幅下限",
      type: "number",
      min: 0.3,
      max: 0.95,
      step: 0.05,
      defaultValue: DEFAULT_PARAMS.longShadowRatio,
      help: "上影或下影占振幅达到该值视为长影线"
    },
    {
      key: "smallBodyRatio",
      label: "小实体占振幅上限",
      type: "number",
      min: 0.05,
      max: 0.6,
      step: 0.05,
      defaultValue: DEFAULT_PARAMS.smallBodyRatio,
      help: "锤子线、流星线、纺锤线的实体上限"
    },
    {
      key: "oppositeShadowRatio",
      label: "反向影线占振幅上限",
      type: "number",
      min: 0,
      max: 0.5,
      step: 0.05,
      defaultValue: DEFAULT_PARAMS.oppositeShadowRatio,
      help: "锤子线/流星线另一侧影线的上限"
    },
    {
      key: "spinningShadowRatio",
      label: "纺锤线两侧影线下限",
      type: "number",
      min: 0.05,
      max: 0.45,
      step: 0.05,
      defaultValue: DEFAULT_PARAMS.spinningShadowRatio,
      help: "纺锤线上影和下影分别占振幅的下限"
    },
    {
      key: "neutralSide",
      label: "十字星/纺锤线方向",
      type: "select",
      defaultValue: DEFAULT_PARAMS.neutralSide,
      options: [
        { value: "auto", label: "按 EMA20 自动" },
        { value: "top", label: "固定见顶" },
        { value: "bottom", label: "固定见底" }
      ],
      help: "自动：前一根收盘 ≥ EMA20 见顶，< EMA20 见底"
    },
    {
      key: "requireColor",
      label: "颜色过滤",
      type: "boolean",
      defaultValue: DEFAULT_PARAMS.requireColor,
      help: "见顶需阴线（收盘 < 开盘），见底需阳线（收盘 > 开盘）；平盘和十字星豁免"
    },
    {
      key: "colorExceptionRatio",
      label: "颜色例外倍数",
      type: "number",
      min: 0,
      max: 10,
      step: 0.5,
      defaultValue: DEFAULT_PARAMS.colorExceptionRatio,
      help: "当前振幅 ≥ 前一根振幅 × 倍数时，颜色不符也放行；0 表示严格颜色"
    },
    {
      key: "minRangeAtr",
      label: "最小振幅（ATR）",
      type: "number",
      min: 0,
      max: 10,
      step: 0.1,
      defaultValue: DEFAULT_PARAMS.minRangeAtr,
      help: "振幅/ATR14 下限；0 表示关闭"
    },
    {
      key: "minVolumeRatio",
      label: "最小量比",
      type: "number",
      min: 0,
      max: 10,
      step: 0.1,
      defaultValue: DEFAULT_PARAMS.minVolumeRatio,
      help: "当前成交量/20 根均量下限；0 表示关闭"
    },
    {
      key: "cooldownBars",
      label: "同方向冷却 K 线数",
      type: "number",
      min: 0,
      max: 100,
      step: 1,
      defaultValue: DEFAULT_PARAMS.cooldownBars,
      help: "避免连续刷屏；0 表示关闭"
    },
    {
      key: "trendFilter",
      label: "趋势背景过滤",
      type: "boolean",
      defaultValue: DEFAULT_PARAMS.trendFilter,
      help: "见顶要求前一根收盘 > EMA20，见底要求 < EMA20"
    }
  ],
  normalizeParams(raw) {
    return { ...readParams(raw) };
  },
  summarize(params) {
    const selected = SINGLE_CANDLE_PATTERNS.filter((pattern) =>
      readParams(params).patterns.includes(pattern.key)
    ).map((pattern) => pattern.label);

    return `单根K线 · ${selected.join(" / ")}`;
  },
  run: runSingleCandle
};
