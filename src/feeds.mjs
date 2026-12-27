/**
 * Live keyless public quantitative & prediction-market data feeds.
 */

export async function fetchManifoldResolved(limit = 50) {
  const url = `https://api.manifold.markets/v0/markets?limit=${Math.min(100, Math.max(10, limit))}`;
  const resp = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!resp.ok) throw new Error(`Manifold API HTTP ${resp.status}`);
  const markets = await resp.json();
  const resolved = markets.filter(
    (m) =>
      m.outcomeType === 'BINARY' &&
      m.isResolved === true &&
      (m.resolution === 'YES' || m.resolution === 'NO') &&
      typeof m.probability === 'number'
  );
  return {
    source: 'manifold.markets',
    fetchedAt: new Date().toISOString(),
    totalScanned: markets.length,
    resolvedCount: resolved.length,
    items: resolved.map((m) => ({
      id: m.id,
      question: m.question,
      prob: Number(m.probability.toFixed(6)),
      outcome: m.resolution === 'YES' ? 1 : 0,
      volume: m.volume || 0,
      url: m.url,
    })),
  };
}

export async function fetchBinanceKlines(symbol = 'BTCUSDT', interval = '1d', limit = 90) {
  const cleanSym = String(symbol).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const url = `https://api.binance.com/api/v3/klines?symbol=${cleanSym}&interval=${interval}&limit=${limit}`;
  const resp = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!resp.ok) throw new Error(`Binance API HTTP ${resp.status}`);
  const klines = await resp.json();
  return {
    source: 'binance.com',
    symbol: cleanSym,
    interval,
    fetchedAt: new Date().toISOString(),
    count: klines.length,
    klines,
  };
}
