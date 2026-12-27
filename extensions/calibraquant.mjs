import crypto from 'node:crypto';
import { Type } from '@sinclair/typebox';

function validatePairs(preds, outcomes) {
  if (!Array.isArray(preds) || !Array.isArray(outcomes) || preds.length === 0 || preds.length !== outcomes.length) {
    throw new RangeError('preds and outcomes must be non-empty arrays of equal length');
  }
  for (let i = 0; i < preds.length; i++) {
    if (!Number.isFinite(preds[i]) || preds[i] < 0 || preds[i] > 1) throw new RangeError(`preds[${i}] out of [0,1]`);
    if (outcomes[i] !== 0 && outcomes[i] !== 1) throw new RangeError(`outcomes[${i}] must be 0 or 1`);
  }
}

function brierScore(preds, outcomes) {
  validatePairs(preds, outcomes);
  return preds.reduce((s, p, i) => s + (p - outcomes[i]) ** 2, 0) / preds.length;
}

function brierSkillScore(preds, outcomes) {
  const bs = brierScore(preds, outcomes);
  const base = outcomes.reduce((a, b) => a + b, 0) / outcomes.length;
  const ref = base * (1 - base);
  return ref === 0 ? (bs === 0 ? 1 : -Infinity) : 1 - bs / ref;
}

function logLoss(preds, outcomes, eps = 1e-15) {
  validatePairs(preds, outcomes);
  return (
    preds.reduce((s, p, i) => {
      const c = Math.min(1 - eps, Math.max(eps, p));
      return s - (outcomes[i] * Math.log(c) + (1 - outcomes[i]) * Math.log(1 - c));
    }, 0) / preds.length
  );
}

function expectedCalibrationError(preds, outcomes, numBins = 10) {
  validatePairs(preds, outcomes);
  const bins = Array.from({ length: numBins }, (_, i) => ({
    binLow: Number((i / numBins).toFixed(4)),
    binHigh: Number(((i + 1) / numBins).toFixed(4)),
    count: 0,
    sp: 0,
    sy: 0,
  }));
  for (let i = 0; i < preds.length; i++) {
    const idx = Math.min(numBins - 1, Math.floor(preds[i] * numBins));
    bins[idx].count += 1;
    bins[idx].sp += preds[i];
    bins[idx].sy += outcomes[i];
  }
  let ece = 0;
  const out = bins.map((b) => {
    if (!b.count) return { binLow: b.binLow, binHigh: b.binHigh, count: 0, avgPred: null, avgOutcome: null, gap: 0 };
    const avgPred = b.sp / b.count;
    const avgOutcome = b.sy / b.count;
    const gap = Math.abs(avgPred - avgOutcome);
    ece += (b.count / preds.length) * gap;
    return {
      binLow: b.binLow,
      binHigh: b.binHigh,
      count: b.count,
      avgPred: Number(avgPred.toFixed(6)),
      avgOutcome: Number(avgOutcome.toFixed(6)),
      gap: Number(gap.toFixed(6)),
    };
  });
  return { ece: Number(ece.toFixed(6)), bins: out };
}

function fractionalKelly({ prob, marketProb, fraction = 0.25, feeBps = 0 }) {
  const fee = Math.max(0, feeBps) / 10000;
  const effectiveCost = Math.min(0.9999, marketProb + fee);
  const b = (1 - effectiveCost) / effectiveCost;
  const edge = prob - effectiveCost;
  const fullKelly = edge > 0 ? Math.max(0, Math.min(1, (prob * b - (1 - prob)) / b)) : 0;
  return {
    prob,
    marketProb,
    effectiveCost: Number(effectiveCost.toFixed(6)),
    edge: Number(edge.toFixed(6)),
    fullKelly: Number(fullKelly.toFixed(6)),
    betFraction: Number((fullKelly * fraction).toFixed(6)),
    evPerDollar: Number((prob * (1 / effectiveCost - 1) - (1 - prob)).toFixed(6)),
  };
}

function canonicalJson(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
}

export default function calibraquantExtension(pi) {
  pi.registerTool({
    name: 'calibraquant_eval',
    label: 'CalibraQuant Calibration & Kelly Evaluator',
    description:
      'Compute empirical Brier Score, Brier Skill Score, Log-Loss, Expected Calibration Error (ECE), optional Fractional Kelly sizing, and a deterministic SHA-256 compute-wager oracle receipt.',
    parameters: Type.Object({
      preds: Type.Array(Type.Number(), { description: 'Predicted probabilities in [0, 1]' }),
      outcomes: Type.Array(Type.Number(), { description: 'Binary outcomes (0 or 1)' }),
      numBins: Type.Optional(Type.Integer({ description: 'Number of ECE reliability bins (default 10)' })),
      kelly: Type.Optional(
        Type.Object({
          prob: Type.Number(),
          marketProb: Type.Number(),
          fraction: Type.Optional(Type.Number()),
          feeBps: Type.Optional(Type.Number()),
        })
      ),
    }),
    async execute(_toolCallId, params) {
      const numBins = params.numBins ?? 10;
      const summary = {
        samples: params.preds.length,
        brierScore: Number(brierScore(params.preds, params.outcomes).toFixed(6)),
        brierSkillScore: Number(brierSkillScore(params.preds, params.outcomes).toFixed(6)),
        logLoss: Number(logLoss(params.preds, params.outcomes).toFixed(6)),
        calibration: expectedCalibrationError(params.preds, params.outcomes, numBins),
      };
      if (params.kelly) summary.kelly = fractionalKelly(params.kelly);
      const canonical = canonicalJson(summary);
      const sha256 = crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
      const receipt = { schema: 'calibraquant.receipt.v1', sha256, canonical_bytes: Buffer.byteLength(canonical, 'utf8'), payload: summary };
      return {
        content: [{ type: 'text', text: JSON.stringify({ summary, receipt }, null, 2) }],
        details: { summary, receipt },
      };
    },
  });
}
