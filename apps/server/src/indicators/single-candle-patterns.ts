import { candleMetrics } from "./candle-patterns";
import type { Kline } from "./types";

export type SingleCandleSide = "top" | "bottom" | "neutral";

export interface SingleCandlePatternDefinition {
  key: string;
  label: string;
  side: SingleCandleSide;
  priority: number;
}

export const SINGLE_CANDLE_PATTERNS: SingleCandlePatternDefinition[] =
  [
    {
      key: "doji",
      label: "十字星",
      side: "neutral",
      priority: 40
    },
    {
      key: "long_upper_shadow",
      label: "长上影线",
      side: "top",
      priority: 50
    },
    {
      key: "long_lower_shadow",
      label: "长下影线",
      side: "bottom",
      priority: 50
    },
    {
      key: "hammer",
      label: "锤子线",
      side: "bottom",
      priority: 60
    },
    {
      key: "shooting_star",
      label: "流星线",
      side: "top",
      priority: 60
    },
    {
      key: "spinning_top",
      label: "纺锤线",
      side: "neutral",
      priority: 30
    }
  ];

export const SINGLE_CANDLE_PATTERN_KEYS =
  SINGLE_CANDLE_PATTERNS.map((pattern) => pattern.key);

export interface SingleCandleShapeParams {
  dojiBodyRatio: number;
  longShadowRatio: number;
  smallBodyRatio: number;
  oppositeShadowRatio: number;
  spinningShadowRatio: number;
}

export interface SingleCandleMetrics {
  body: number;
  range: number;
  bodyRatio: number;
  upperRatio: number;
  lowerRatio: number;
  bullish: boolean;
}

export function singleCandleMetrics(
  kline: Kline
): SingleCandleMetrics | null {
  const metrics = candleMetrics(kline);

  if (!Number.isFinite(metrics.range) || metrics.range <= 0) {
    return null;
  }

  return {
    body: metrics.body,
    range: metrics.range,
    bodyRatio: metrics.bodyRatio,
    upperRatio: metrics.upper / metrics.range,
    lowerRatio: metrics.lower / metrics.range,
    bullish: metrics.bullish
  };
}

/**
 * 单根 K 线形态检测（纯形状规则）。
 *
 * 这里不判断方向、趋势、量能、ATR 和冷却；这些由条件层处理。
 */
export function detectSingleCandlePatterns(
  metrics: SingleCandleMetrics,
  params: SingleCandleShapeParams
): SingleCandlePatternDefinition[] {
  const hits: SingleCandlePatternDefinition[] = [];
  const add = (key: string) => {
    const pattern = SINGLE_CANDLE_PATTERNS.find(
      (item) => item.key === key
    );

    if (pattern) {
      hits.push(pattern);
    }
  };

  if (metrics.bodyRatio <= params.dojiBodyRatio) {
    add("doji");
  }

  if (metrics.upperRatio >= params.longShadowRatio) {
    add("long_upper_shadow");
  }

  if (metrics.lowerRatio >= params.longShadowRatio) {
    add("long_lower_shadow");
  }

  if (
    metrics.lowerRatio >= params.longShadowRatio &&
    metrics.upperRatio <= params.oppositeShadowRatio &&
    metrics.bodyRatio <= params.smallBodyRatio
  ) {
    add("hammer");
  }

  if (
    metrics.upperRatio >= params.longShadowRatio &&
    metrics.lowerRatio <= params.oppositeShadowRatio &&
    metrics.bodyRatio <= params.smallBodyRatio
  ) {
    add("shooting_star");
  }

  if (
    metrics.bodyRatio <= params.smallBodyRatio &&
    metrics.upperRatio >= params.spinningShadowRatio &&
    metrics.lowerRatio >= params.spinningShadowRatio
  ) {
    add("spinning_top");
  }

  return hits;
}
