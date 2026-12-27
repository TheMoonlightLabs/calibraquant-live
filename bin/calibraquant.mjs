#!/usr/bin/env node
import {
  brierScore,
  brierSkillScore,
  logLoss,
  expectedCalibrationError,
  fractionalKelly,
  walkForwardCryptoBacktest,
  buildReceipt,
} from '../src/metrics.mjs';
import { fetchManifoldResolved, fetchBinanceKlines } from '../src/feeds.mjs';

const args = process.argv.slice(2);
const asJson = args.includes('--json');

function print(obj) {
  if (asJson) {
    console.log(JSON.stringify(obj, null, 2));
  } else {
    console.log(JSON.stringify(obj, null, 2));
  }
}

async function main() {
  if (args.includes('--live-binance')) {
    const idx = args.indexOf('--live-binance');
    const sym = args[idx + 1] && !args[idx + 1].startsWith('--') ? args[idx + 1] : 'BTCUSDT';
    const feed = await fetchBinanceKlines(sym, '1d', 90);
    const bt = walkForwardCryptoBacktest(feed.klines);
    const receipt = buildReceipt({
      mode: 'live-binance-walk-forward',
      symbol: feed.symbol,
      samples: bt.samples,
      brierScore: bt.brierScore,
      ece: bt.ece,
      logLoss: bt.logLoss,
      finalEquity: bt.finalEquity,
    });
    print({ feed: { source: feed.source, symbol: feed.symbol, count: feed.count }, backtest: bt, receipt });
    return;
  }

  if (args.includes('--live-manifold')) {
    const feed = await fetchManifoldResolved(100);
    if (feed.resolvedCount === 0) {
      print({ feed, note: 'No resolved binary markets in latest 100 slice.' });
      return;
    }
    const preds = feed.items.map((x) => x.prob);
    const outcomes = feed.items.map((x) => x.outcome);
    const summary = {
      resolvedCount: feed.resolvedCount,
      brierScore: Number(brierScore(preds, outcomes).toFixed(6)),
      brierSkillScore: Number(brierSkillScore(preds, outcomes).toFixed(6)),
      logLoss: Number(logLoss(preds, outcomes).toFixed(6)),
      calibration: expectedCalibrationError(preds, outcomes, 10),
    };
    const receipt = buildReceipt({ mode: 'live-manifold-calibration', ...summary });
    print({ feed: { source: feed.source, totalScanned: feed.totalScanned }, summary, receipt });
    return;
  }

  // Default: --demo deterministic empirical calibration & Kelly demo
  const demoPreds = [0.12, 0.22, 0.35, 0.48, 0.55, 0.63, 0.74, 0.81, 0.88, 0.94];
  const demoOutcomes = [0, 0, 0, 1, 1, 1, 1, 1, 1, 1];
  const summary = {
    mode: 'demo',
    brierScore: Number(brierScore(demoPreds, demoOutcomes).toFixed(6)),
    brierSkillScore: Number(brierSkillScore(demoPreds, demoOutcomes).toFixed(6)),
    logLoss: Number(logLoss(demoPreds, demoOutcomes).toFixed(6)),
    calibration: expectedCalibrationError(demoPreds, demoOutcomes, 5),
    kellyExample: fractionalKelly({ prob: 0.62, marketProb: 0.52, fraction: 0.25, feeBps: 100 }),
  };
  const receipt = buildReceipt(summary);
  print({ summary, receipt });
}

main().catch((err) => {
  console.error('CalibraQuant error:', err.message);
  process.exit(1);
});
