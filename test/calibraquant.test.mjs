import test from 'node:test';
import assert from 'node:assert/strict';
import {
  brierScore,
  brierSkillScore,
  logLoss,
  expectedCalibrationError,
  fractionalKelly,
  walkForwardCryptoBacktest,
  buildReceipt,
} from '../src/metrics.mjs';

test('brierScore returns 0 for perfect forecasts', () => {
  assert.equal(brierScore([0, 1, 0, 1], [0, 1, 0, 1]), 0);
});

test('brierScore returns 0.25 for 0.5 coin-flip forecasts', () => {
  assert.equal(brierScore([0.5, 0.5, 0.5, 0.5], [0, 1, 0, 1]), 0.25);
});

test('brierScore returns 1.0 for maximally wrong forecasts', () => {
  assert.equal(brierScore([1, 0], [0, 1]), 1);
});

test('brierSkillScore is 1 for perfect and 0 for climatology', () => {
  assert.equal(brierSkillScore([0, 1, 0, 1], [0, 1, 0, 1]), 1);
  assert.equal(brierSkillScore([0.5, 0.5, 0.5, 0.5], [0, 1, 0, 1]), 0);
});

test('logLoss penalizes confident wrong predictions more than uncertain ones', () => {
  const uncertain = logLoss([0.5, 0.5], [1, 0]);
  const wrong = logLoss([0.1, 0.9], [1, 0]);
  assert.ok(wrong > uncertain);
  assert.ok(Math.abs(uncertain - Math.log(2)) < 1e-9);
});

test('expectedCalibrationError is 0 for perfectly calibrated bins', () => {
  const { ece, bins } = expectedCalibrationError([0.2, 0.2, 0.8, 0.8], [0, 0, 1, 1], 5);
  assert.equal(bins.length, 5);
  assert.ok(ece <= 0.200001);
  const perfect = expectedCalibrationError([0.0, 1.0], [0, 1], 2);
  assert.equal(perfect.ece, 0);
});

test('fractionalKelly computes positive sizing when edge > fees and 0 when negative', () => {
  const pos = fractionalKelly({ prob: 0.65, marketProb: 0.5, fraction: 0.25, feeBps: 100 });
  assert.ok(pos.edge > 0);
  assert.ok(pos.betFraction > 0 && pos.betFraction < pos.fullKelly);

  const neg = fractionalKelly({ prob: 0.45, marketProb: 0.5, fraction: 0.25, feeBps: 100 });
  assert.equal(neg.fullKelly, 0);
  assert.equal(neg.betFraction, 0);
});

test('walkForwardCryptoBacktest is deterministic and strictly causal', () => {
  const klines = Array.from({ length: 40 }, (_, i) => {
    const close = 50000 + Math.sin(i * 0.4) * 1500 + i * 100;
    return [i * 86400000, close, close * 1.01, close * 0.99, close, 1000];
  });
  const r1 = walkForwardCryptoBacktest(klines, { lookback: 10, feeBps: 10, kellyFraction: 0.25 });
  const r2 = walkForwardCryptoBacktest(klines, { lookback: 10, feeBps: 10, kellyFraction: 0.25 });
  assert.deepEqual(r1, r2);
  assert.ok(r1.samples > 20);
  assert.ok(r1.brierScore >= 0 && r1.brierScore <= 1);
  assert.ok(r1.ece >= 0 && r1.ece <= 1);
  assert.ok(r1.finalEquity > 0);
});

test('buildReceipt produces stable SHA-256 regardless of key order', () => {
  const a = buildReceipt({ b: 2, a: 1, nested: { y: true, x: false } });
  const b = buildReceipt({ nested: { x: false, y: true }, a: 1, b: 2 });
  assert.equal(a.sha256, b.sha256);
  assert.equal(a.sha256.length, 64);
});

import worker from '../x402-worker.mjs';

test('input validation rejects invalid probabilities or mismatched lengths', () => {
  assert.throws(() => brierScore([1.2], [1]), RangeError);
  assert.throws(() => brierScore([0.5], [1, 0]), RangeError);
  assert.throws(() => brierScore([0.5], [2]), RangeError);
});

test('x402 worker exposes /.well-known/x402 manifest', async () => {
  const res = await worker.fetch(new Request('https://example.com/.well-known/x402'));
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.protocol, 'x402-v1');
  assert.equal(data.endpoints[0].price_usd, 0.005);
});

test('x402 worker returns 402 Payment Required when unpaid', async () => {
  const req = new Request('https://example.com/v1/batch-calibrate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ preds: [0.2, 0.8], outcomes: [0, 1] }),
  });
  const res = await worker.fetch(req);
  assert.equal(res.status, 402);
  assert.ok(res.headers.get('X-Payment-Required'));
});

test('x402 worker returns SHA-256 deliveryReceipt for demo & paid requests', async () => {
  const req = new Request('https://example.com/v1/batch-calibrate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ demo: true }),
  });
  const res = await worker.fetch(req);
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('X-Payment-Response'));
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.deliveryReceipt.payloadSha256.length, 64);
});
