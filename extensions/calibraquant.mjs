import { Type } from '@sinclair/typebox';
import {
  brierScore,
  brierSkillScore,
  logLoss,
  expectedCalibrationError,
  fractionalKelly,
  buildReceipt,
} from '../src/metrics.mjs';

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
      if (params.kelly) {
        summary.kelly = fractionalKelly(params.kelly);
      }
      const receipt = buildReceipt(summary);
      return {
        content: [{ type: 'text', text: JSON.stringify({ summary, receipt }, null, 2) }],
        details: { summary, receipt },
      };
    },
  });
}
