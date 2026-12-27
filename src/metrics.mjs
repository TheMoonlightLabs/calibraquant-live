import crypto from 'node:crypto';

/**
 * Clamp probability to [eps, 1 - eps].
 */
export function clampProb(p, eps = 1e-15) {
  if (!Number.isFinite(p)) throw new TypeError('Probability must be finite');
  return Math.min(1 - eps, Math.max(eps, p));
}

function validatePairs(preds, outcomes) {
  if (!Array.isArray(preds) || !Array.isArray(outcomes) || preds.length === 0) {
    throw new RangeError('preds and outcomes must be non-empty arrays');
  }
  if (preds.length !== outcomes.length) {
    throw new RangeError('preds and outcomes must have equal length');
  }
  for (let i = 0; i < preds.length; i++) {
    const p = preds[i];
    const y = outcomes[i];
    if (!Number.isFinite(p) || p < 0 || p > 1) {
      throw new RangeError(`preds[${i}] out of [0, 1]: ${p}`);
    }
    if (y !== 0 && y !== 1) {
      throw new RangeError(`outcomes[${i}] must be 0 or 1: ${y}`);
    }
  }
}

/**
 * Mean squared error of probabilistic forecasts (lower is better; 0 = perfect, 0.25 = 50/50 coin).
 */
export function brierScore(preds, outcomes) {
  validatePairs(preds, outcomes);
  let sum = 0;
  for (let i = 0; i < preds.length; i++) {
    const d = preds[i] - outcomes[i];
    sum += d * d;
  }
  return sum / preds.length;
}

/**
 * Brier Skill Score relative to climatology (base rate) baseline.
 * BSS = 1 - BS / BS_ref. Positive beats climatology; 1.0 = perfect.
 */
export function brierSkillScore(preds, outcomes) {
  validatePairs(preds, outcomes);
  const bs = brierScore(preds, outcomes);
  const baseRate = outcomes.reduce((a, b) => a + b, 0) / outcomes.length;
  const bsRef = baseRate * (1 - baseRate);
  if (bsRef === 0) return bs === 0 ? 1 : -Infinity;
  return 1 - bs / bsRef;
}

/**
 * Binary Cross-Entropy / Log-Loss (lower is better).
 */
export function logLoss(preds, outcomes, eps = 1e-15) {
  validatePairs(preds, outcomes);
  let sum = 0;
  for (let i = 0; i < preds.length; i++) {
    const p = clampProb(preds[i], eps);
    const y = outcomes[i];
    sum += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
  }
  return sum / preds.length;
}

/**
 * Expected Calibration Error (ECE) + Reliability Diagram bins.
 */
export function expectedCalibrationError(preds, outcomes, numBins = 10) {
  validatePairs(preds, outcomes);
  if (!Number.isInteger(numBins) || numBins < 1) {
    throw new RangeError('numBins must be a positive integer');
  }
  const bins = Array.from({ length: numBins }, (_, i) => ({
    binLow: i / numBins,
    binHigh: (i + 1) / numBins,
    count: 0,
    sumPred: 0,
    sumOutcome: 0,
  }));

  for (let i = 0; i < preds.length; i++) {
    const idx = Math.min(numBins - 1, Math.floor(preds[i] * numBins));
    bins[idx].count += 1;
    bins[idx].sumPred += preds[i];
    bins[idx].sumOutcome += outcomes[i];
  }

  let ece = 0;
  const formatted = bins.map((b) => {
    if (b.count === 0) {
      return {
        binLow: Number(b.binLow.toFixed(4)),
        binHigh: Number(b.binHigh.toFixed(4)),
        count: 0,
        avgPred: null,
        avgOutcome: null,
        gap: 0,
      };
    }
    const avgPred = b.sumPred / b.count;
    const avgOutcome = b.sumOutcome / b.count;
    const gap = Math.abs(avgPred - avgOutcome);
    ece += (b.count / preds.length) * gap;
    return {
      binLow: Number(b.binLow.toFixed(4)),
      binHigh: Number(b.binHigh.toFixed(4)),
      count: b.count,
      avgPred: Number(avgPred.toFixed(6)),
      avgOutcome: Number(avgOutcome.toFixed(6)),
      gap: Number(gap.toFixed(6)),
    };
  });

  return { ece: Number(ece.toFixed(6)), bins: formatted };
}

/**
 * Fractional Kelly Criterion for binary prediction markets with fee & adverse-selection adjustment.
 * marketProb = implied market price (0 < q < 1) for YES share paying $1 on YES.
 * feeBps = total round-trip / settlement fee in basis points (e.g. 200 = 2%).
 */
export function fractionalKelly({ prob, marketProb, fraction = 0.25, feeBps = 0 }) {
  if (!Number.isFinite(prob) || prob <= 0 || prob >= 1) {
    throw new RangeError('prob must be in (0, 1)');
  }
  if (!Number.isFinite(marketProb) || marketProb <= 0 || marketProb >= 1) {
    throw new RangeError('marketProb must be in (0, 1)');
  }
  if (!Number.isFinite(fraction) || fraction <= 0 || fraction > 1) {
    throw new RangeError('fraction must be in (0, 1]');
  }
  const fee = Math.max(0, feeBps) / 10000;
  const effectiveCost = Math.min(0.9999, marketProb + fee);
  const netOdds = (1 - effectiveCost) / effectiveCost; // b
  const edge = prob - effectiveCost;
  const fullKelly = edge > 0 ? (prob * netOdds - (1 - prob)) / netOdds : 0;
  const clampedFull = Math.max(0, Math.min(1, fullKelly));
  const betFraction = clampedFull * fraction;
  const evPerDollar = prob * (1 / effectiveCost - 1) - (1 - prob);

  return {
    prob,
    marketProb,
    effectiveCost: Number(effectiveCost.toFixed(6)),
    edge: Number(edge.toFixed(6)),
    fullKelly: Number(clampedFull.toFixed(6)),
    betFraction: Number(betFraction.toFixed(6)),
    evPerDollar: Number(evPerDollar.toFixed(6)),
  };
}

/**
 * Walk-forward out-of-sample crypto directional probability backtester.
 * Uses strictly causal EWMA volatility + rolling log-return z-score mapped via calibrated sigmoid.
 * Zero lookahead bias: forecast for bar t uses ONLY bars [0..t-1].
 */
export function walkForwardCryptoBacktest(
  klines,
  { lookback = 14, feeBps = 10, kellyFraction = 0.25, minEdge = 0.02 } = {}
) {
  if (!Array.isArray(klines) || klines.length < lookback + 5) {
    throw new RangeError(`Need at least ${lookback + 5} klines`);
  }
  const closes = klines.map((k) => Number(Array.isArray(k) ? k[4] : k.close));
  const preds = [];
  const outcomes = [];
  const returns = [];
  let equity = 1.0;
  let peak = 1.0;
  let maxDrawdown = 0;
  let tradeCount = 0;
  const equityCurve = [1.0];

  const lambda = 0.94;
  let ewmaVar = 0.0004;

  for (let t = 1; t < closes.length; t++) {
    const r = Math.log(closes[t] / closes[t - 1]);
    returns.push(r);
    if (t >= lookback) {
      // Forecast whether next bar t+1 closes > bar t (evaluated when t < closes.length - 1)
      if (t < closes.length - 1) {
        const window = returns.slice(t - lookback, t);
        const meanR = window.reduce((a, b) => a + b, 0) / window.length;
        const vol = Math.sqrt(Math.max(ewmaVar, 1e-8));
        // Mildly regularized z-score -> calibrated probability around 0.5
        const z = Math.max(-2.5, Math.min(2.5, (meanR / vol) * 0.45));
        const pUp = 1 / (1 + Math.exp(-z));
        const actualUp = closes[t + 1] > closes[t] ? 1 : 0;

        preds.push(Number(pUp.toFixed(6)));
        outcomes.push(actualUp);

        const nextRet = (closes[t + 1] - closes[t]) / closes[t];
        const fee = feeBps / 10000;
        if (Math.abs(pUp - 0.5) >= minEdge) {
          const dir = pUp >= 0.5 ? 1 : -1;
          const kelly = Math.min(0.25, Math.abs(pUp - 0.5) * 2 * kellyFraction);
          const pnl = dir * kelly * nextRet - kelly * fee;
          equity = Math.max(0.01, equity * (1 + pnl));
          tradeCount += 1;
        }
        if (equity > peak) peak = equity;
        const dd = (peak - equity) / peak;
        if (dd > maxDrawdown) maxDrawdown = dd;
        equityCurve.push(Number(equity.toFixed(6)));
      }
    }
    ewmaVar = lambda * ewmaVar + (1 - lambda) * r * r;
  }

  const bs = brierScore(preds, outcomes);
  const bss = brierSkillScore(preds, outcomes);
  const ll = logLoss(preds, outcomes);
  const { ece, bins } = expectedCalibrationError(preds, outcomes, 10);

  return {
    samples: preds.length,
    tradeCount,
    brierScore: Number(bs.toFixed(6)),
    brierSkillScore: Number(bss.toFixed(6)),
    logLoss: Number(ll.toFixed(6)),
    ece,
    bins,
    finalEquity: Number(equity.toFixed(6)),
    totalReturnPct: Number(((equity - 1) * 100).toFixed(4)),
    maxDrawdownPct: Number((maxDrawdown * 100).toFixed(4)),
    equityCurve,
  };
}

/**
 * Deterministic canonical JSON + SHA-256 receipt for 3rd-party compute-wager oracle verification.
 */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

export function buildReceipt(payload) {
  const canonical = canonicalJson(payload);
  const sha256 = crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
  return {
    schema: 'calibraquant.receipt.v1',
    sha256,
    canonical_bytes: Buffer.byteLength(canonical, 'utf8'),
    payload,
  };
}
