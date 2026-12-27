import {
  brierScore,
  brierSkillScore,
  logLoss,
  expectedCalibrationError,
  fractionalKelly,
} from './src/metrics.mjs';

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
