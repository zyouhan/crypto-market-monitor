export interface BinanceSymbolMapping {
  requestSymbol: string;
  priceScale: number;
}

/**
 * Binance USDT-M 永续里部分币种以 1000 倍合约上市（例如 1000PEPEUSDT），
 * 而用户配置和 OKX 使用原始币种（PEPEUSDT / PEPE-USDT-SWAP）。
 *
 * 拉取 Binance 时映射到 1000 倍合约，并把价格除以 1000、成交量乘以 1000，
 * 保证两个数据源的价格语义一致。
 */
const BINANCE_FUTURES_ALIASES: Record<
  string,
  BinanceSymbolMapping
> = {
  PEPEUSDT: { requestSymbol: "1000PEPEUSDT", priceScale: 1000 },
  SHIBUSDT: { requestSymbol: "1000SHIBUSDT", priceScale: 1000 },
  BONKUSDT: { requestSymbol: "1000BONKUSDT", priceScale: 1000 },
  FLOKIUSDT: { requestSymbol: "1000FLOKIUSDT", priceScale: 1000 },
  LUNCUSDT: { requestSymbol: "1000LUNCUSDT", priceScale: 1000 },
  XECUSDT: { requestSymbol: "1000XECUSDT", priceScale: 1000 },
  SATSUSDT: { requestSymbol: "1000SATSUSDT", priceScale: 1000 },
  RATSUSDT: { requestSymbol: "1000RATSUSDT", priceScale: 1000 },
  CHEEMSUSDT: {
    requestSymbol: "1000CHEEMSUSDT",
    priceScale: 1000
  },
  WHYUSDT: { requestSymbol: "1000WHYUSDT", priceScale: 1000 }
};

export function resolveBinanceSymbol(
  symbol: string
): BinanceSymbolMapping {
  const normalized = symbol.trim().toUpperCase();

  return (
    BINANCE_FUTURES_ALIASES[normalized] ?? {
      requestSymbol: normalized,
      priceScale: 1
    }
  );
}
