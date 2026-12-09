export const INTERVALS = [
  "1m",
  "3m",
  "5m",
  "15m",
  "30m",
  "1h",
  "2h",
  "4h",
  "6h",
  "8h",
  "12h",
  "1d",
  "3d",
  "1w",
  "1M"
] as const;

export type Interval = (typeof INTERVALS)[number];

/**
 * 周期排序权重：越短越靠前；未知周期排在最后。
 */
export function intervalRank(interval: string): number {
  const index = INTERVALS.indexOf(interval as Interval);

  return index >= 0 ? index : INTERVALS.length;
}
