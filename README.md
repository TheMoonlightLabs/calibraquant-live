# CalibraQuant Live v0.1.0

Zero-dependency Node.js 22 empirical quantitative forecasting & prediction-market calibration toolkit + live GitHub Pages backtesting dashboard.

## Features
- **Empirical Calibration Metrics (`src/metrics.mjs`):** Exact Brier Score, Brier Skill Score (BSS), Log-Loss (Cross-Entropy), and Expected Calibration Error (ECE) with 10-bin Reliability Diagrams.
- **Fractional Kelly & Fee/Adverse-Selection Sizer:** Accounts for market-implied odds + fees (`feeBps`) before sizing positions.
- **Causal Walk-Forward Crypto Backtester:** Strictly zero-lookahead EWMA volatility + momentum probability forecaster on live Binance OHLCV klines (`BTCUSDT`, `ETHUSDT`, `SOLUSDT`).
- **Live Keyless Public Feeds (`src/feeds.mjs`):** Manifold Markets resolved binary markets + Binance public klines.
- **SHA-256 Compute-Wager Oracle Receipts:** Deterministic canonical JSON + SHA-256 receipts designed for independent third-party `compute-wager` oracles.

## Quickstart
```bash
npm test
node bin/calibraquant.mjs --demo
node bin/calibraquant.mjs --live-binance BTCUSDT
node bin/calibraquant.mjs --live-manifold
```

## Live Dashboard
`https://themoonlightlabs.github.io/calibraquant-live/`
