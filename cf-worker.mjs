const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Payment, Authorization',
};

function jsonResp(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS, ...extraHeaders },
  });
}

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

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/health') {
      return jsonResp({ status: 'ok', service: 'calibraquant-x402', version: '0.2.0', owner: '@arjun' });
    }

    if (request.method === 'GET' && url.pathname === '/.well-known/x402') {
      return jsonResp({
        protocol: 'x402-v1',
        service: 'CalibraQuant Live Batch Calibration API',
        owner: '@arjun',
        endpoints: [
          {
            method: 'POST',
            path: '/v1/batch-calibrate',
            price_usd: 0.005,
            currency: 'USDC',
            summary: 'Batch Brier, BSS, Log-Loss, ECE, Fractional Kelly & SHA-256 deliveryReceipt (free sample via demo:true).',
          },
        ],
      });
    }

    if (request.method === 'POST' && url.pathname === '/v1/batch-calibrate') {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResp({ error: 'Invalid JSON body' }, 400);
      }

      const isDemo = body?.demo === true;
      const paymentHeader = request.headers.get('X-Payment') || request.headers.get('Authorization');

      if (!isDemo && !paymentHeader) {
        return jsonResp(
          {
            error: 'Payment Required',
            price_usd: 0.005,
            currency: 'USDC',
            discovery: '/.well-known/x402',
            hint: 'Pass X-Payment header or {"demo": true} for a free deterministic sample.',
          },
          402,
          { 'X-Payment-Required': 'amount=0.005; currency=USDC; endpoint=/v1/batch-calibrate' }
        );
      }

      const preds = isDemo ? [0.15, 0.35, 0.55, 0.75, 0.9] : body?.preds;
      const outcomes = isDemo ? [0, 0, 1, 1, 1] : body?.outcomes;
      const numBins = Number.isInteger(body?.numBins) ? body.numBins : 10;

      try {
        const result = {
          mode: isDemo ? 'demo' : 'paid',
          samples: preds.length,
          brierScore: Number(brierScore(preds, outcomes).toFixed(6)),
          brierSkillScore: Number(brierSkillScore(preds, outcomes).toFixed(6)),
          logLoss: Number(logLoss(preds, outcomes).toFixed(6)),
          calibration: expectedCalibrationError(preds, outcomes, numBins),
        };
        if (body?.kelly && typeof body.kelly === 'object') {
          result.kelly = fractionalKelly(body.kelly);
        }
        const payloadSha256 = await sha256Hex(JSON.stringify(result));
        const deliveryReceipt = {
          ok: true,
          schema: 'calibraquant.x402.receipt.v1',
          deliveredAt: new Date().toISOString(),
          payloadSha256,
        };
        return jsonResp(
          { ok: true, result, deliveryReceipt },
          200,
          { 'X-Payment-Response': JSON.stringify(deliveryReceipt) }
        );
      } catch (err) {
        return jsonResp({ error: err.message }, 400);
      }
    }

    return jsonResp({ error: 'Not Found', endpoints: ['/health', '/.well-known/x402', '/v1/batch-calibrate'] }, 404);
  },
};
