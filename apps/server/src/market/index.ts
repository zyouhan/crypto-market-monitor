import { getKlines as getBinanceKlines } from "./binance";
import {
  getOkxKlines,
  supportsOkxInterval
} from "./okx";

import type { Kline } from "../indicators/types";

export type MarketSource = "OKX" | "BINANCE";

export interface MarketKlines {
  klines: Kline[];
  source: MarketSource;
  warnings: string[];
}

export interface MarketKlineOptions {
  /**
   * 是否保留当前未完成 K 线。
   * 默认 false，其他调用方仍然只拿已收盘数据。
   */
  includeUnclosed?: boolean;
}

let okxDisabledUntil = 0;

const OKX_COOLDOWN_MS = 60_000;

/**
 * OKX 没有上架的标的（如 ANTUSDT）。
 *
 * 这类错误不应该触发全局熔断，否则所有标的都会被连带切到 Binance，
 * 像 PEPE 这种 Binance 使用 1000 倍合约的标的就会报接口异常。
 */
const okxUnsupportedSymbols = new Set<string>();

function normalizeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase();
}

function isInstrumentMissing(error: unknown): boolean {
  return (
    error instanceof Error && error.message.includes("51001")
  );
}

function isOkxAvailable(): boolean {
  return Date.now() >= okxDisabledUntil;
}

export async function getMarketKlines(
  symbol: string,
  interval: string,
  limit = 300,
  options: MarketKlineOptions = {}
): Promise<MarketKlines> {
  const warnings: string[] = [];
  const symbolKey = normalizeSymbol(symbol);
  let okxError: string | null = null;

  if (!supportsOkxInterval(interval)) {
    warnings.push(`OKX 不支持 ${interval}，使用 Binance`);
  } else if (okxUnsupportedSymbols.has(symbolKey)) {
    warnings.push("OKX 不支持该标的，使用 Binance");
  } else if (!isOkxAvailable()) {
    warnings.push("OKX 处于短时熔断，使用 Binance");
  } else {
    try {
      const klines = await getOkxKlines(
        symbol,
        interval,
        limit,
        options
      );

      if (klines.length > 0) {
        okxDisabledUntil = 0;
        return { klines, source: "OKX", warnings };
      }

      okxError = "OKX 返回空 K 线";
    } catch (error) {
      if (isInstrumentMissing(error)) {
        okxUnsupportedSymbols.add(symbolKey);
        warnings.push("OKX 不支持该标的，使用 Binance");
        console.warn(
          `[Market] ${symbol} 不在 OKX，后续只用 Binance`
        );
      } else {
        okxError =
          error instanceof Error ? error.message : String(error);
        okxDisabledUntil = Date.now() + OKX_COOLDOWN_MS;
        warnings.push(`OKX 失败: ${okxError}`);
        console.warn(
          `[Market] ${symbol} ${interval} OKX 失败，回退 Binance: ${okxError}`
        );
      }
    }
  }

  try {
    const klines = await getBinanceKlines(
      symbol,
      interval,
      limit,
      options
    );

    if (klines.length === 0) {
      throw new Error("Binance 返回空 K 线");
    }

    if (okxError) {
      warnings.push("已回退 Binance");
    }

    return { klines, source: "BINANCE", warnings };
  } catch (error) {
    const binanceError =
      error instanceof Error ? error.message : String(error);

    const messages = [];

    if (okxError) {
      messages.push(`OKX: ${okxError}`);
    }

    messages.push(`Binance: ${binanceError}`);

    throw new Error(messages.join(" | "));
  }
}

export { supportsOkxInterval };
