# Token Radar v3

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/micayuna/token-radar-01-v3/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/micayuna/token-radar-01-v3/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for make.fun's token-radar-01 bounty: 198 pre-token protocols ranked by an implied value fitted from the snapshot itself — 40 watchlist + 138 below the $50M floor + 20 off-list above it (the top 20 by TVL among the pre-token protocols above the floor that pass every visible leg of the watchlist rule; the only leg that can leave them out is the parent-protocol leg, which the snapshot does not show — their launch odds carry the measured step-down), all 758 snapshot protocols accounted for in the ledger.

## The model (lib/model.ts)

- `fitSizeCurve` — Huber-robust log-log size curve, ln(mcap) = a + b·ln(TVL), fitted on the screened comps (CEX, bridge and CDP tokens leave the fit — their market caps price other businesses, not the protocol's TVL).
- `categoryStats` — peer odds per category: smoothed token rate + median mcap/TVL multiple, shrunk toward the global median.
- `impliedValue` — launch value (curve × peers × growth × age) × launch probability, so the board total is an expected value ($377M on the sealed snapshot), not a flat multiplication. Off-list rows carry the measured odds step-down from `offListStepDown`, and `exclusionReason` names the parent-protocol leg — the only leg that can leave them out — for each one. No exchange, bridge, wrapped, staked or versioned product of a token that already trades is ever ranked.
- `bootstrapRankRanges` — 200 seeded bootstrap resamples; every row carries a P10–P90 rank range and a P25–P75 value range.
- `farmPlan` — concrete steps with costs and time, plus a pro-rata claim estimate and a net-of-fees verdict. Gas is charged on the protocol's cheapest chain (every step names that chain); the claim assumes the protocol shares 5–10% of supply with early users and your activity is ~0.001% of early usage (claim = implied × 7.5e-7). Verdicts: Worth farming = net of fees above $0; Marginal = the claim covers at least half the cost (net > −cost/2); otherwise Skip.
- `validateValueModel` / `validateOddsModel` — repeated 2-fold held-out tests (a value term survives only if it lowers mean RMSE and wins both folds in at least 3 of 5 seeded repeats; an odds term survives only if Brier falls in both folds), chronological walk-forward over the terms the ladder kept, P25–P75 range honesty, Brier and AUC. The odds ladder adds log TVL, age, the log TVL × age interaction and chain count to the category peer rate. A slug-length placebo is included to prove the test can say no.
- `accountLedger` — ranked + live-token comps + set-aside with reasons = 758 (ranked 198 + comps 128 + set-aside 432). The "Pre-token above the floor, left out" bucket holds the 72 clean protocols the top-20 off-list cut leaves behind (92 clean above the floor, 20 ranked).

## Run

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
```

Reads the sealed snapshot, writes board.json, data.js, dashboard/, screenshots/ and dossier.json into the output dir. Deterministic: two runs write identical bytes.

## Files

- `main.ts` — entrypoint (Node 22, stdlib only)
- `lib/model.ts` — the value model, farm plans, validation, ledger
- `dashboard/` — index.html, app.css, app.js (source under 64 KB, no network)
- `screenshots/` — board, detail, filtered, model-validation views

---

<sub>Entered on [make.fun](https://make.fun/?ref=tvfbjxfd&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
