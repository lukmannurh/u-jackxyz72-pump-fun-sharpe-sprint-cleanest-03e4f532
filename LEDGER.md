# LEDGER — u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532

- Competition: Pump.fun Sharpe Sprint — Cleanest Paper Bot Wins
- Slug: u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532
- Prize: $1 / $0.60 / $0.40 for 1st / 2nd / 3rd (prize needs net PnL > 0)
- Deadline: 28 Nov 2026 24:00 WIB (17:00 UTC)
- Final window: 6 hours of pump.fun data recorded after entries close
- Harness: pumpfun-replay/v2, capital 10 SOL, max 5 open positions,
  max order 1% of real reserve, max 16 orders/batch, latency 2 slots
- Guardrail: >= 0.01 SOL round trip on each of >= 20 coins; max drawdown <= 50%
- Scoring: hourly Sharpe ratio on the 6h final window, highest first

## Build

- Kit init: `makefun anchor 8d4c96bf13419bc00cc67c68c4cdd74995185c02 round 34344067`
  (28 Nov 2026 ~10:12 WIB, keypair ~/workspace/makefun/makefun-keypair.json)
- NOTE: `makefun record` REFUSED for this competition (HTTP 400: "does not
  take recorded transcripts: its entries upload their transcripts (a bundle
  or loose files) as the requirements say"). This competition uses
  bundle-uploaded transcripts, not live recording. Build session (subagent)
  began 28 Nov 2026 ~09:49 WIB, inside the competition window (opened
  25 Nov 2026 17:00 UTC); parent bundles the session at submit time.
- Strategy: launch sniper tuned for Sharpe, written fresh in strategy.ts
  (not copied from any other entry; lessons from the sister replay-sprint
  entry's V1/V3 were design input only). Entry: age <= 3 slots, creator's
  own buy in the create slot 0.75–2.5 SOL, >= 6 trades, >= 2 distinct
  buyers, >= 2 SOL net inflow over 10 slots, real SOL 0.3–30. First buy
  0.3 SOL, up to 3 adds of 0.3 SOL while the tape stays alive (price at
  most 10% below the last buy, >= 2 slots apart). Exits: +5% take-profit,
  -20% stop, 10-slot max hold, out at once when the creator sells.
  Probes 0.01 SOL pace 25 coins / 6h window for the guardrail.
  Max 4 main positions + 1 probe slot.
- vendor/makefun-bot.ts: copied from kit SDK shim (`sdk/ts/makefun-bot.ts`),
  cmp byte-identical.
- What changed vs the sister replay-sprint V1 (tight momentum, dev -0.607 SOL):
  entry moved to the launch itself (age <= 3 slots instead of >= 300), the
  creator-buy + early-trades + inflow filter replaces the momentum window,
  adds replace the no-pyramid rule (averaging down <= 10% into a live tape
  roughly doubled dev net), exits tightened to +5%/-20%/10 slots, and the
  pace target is the 6h final window (25 coins) instead of 24h.

## Grading (grade-local, --driver process, --worktree, node v24.22.1)

- Dev grade: net PnL **+0.802879390 SOL** (return +8.03%, 90% interval
  0.147 .. 1.579 SOL), **hourly Sharpe 0.425**, Sortino 2.84,
  max drawdown 1.50%, win rate 36.7%,
  251 fills over 76 coins, 79 round trips, 0 rejected, 5 failed.
  Fees 0.346 SOL curve + 0.027 SOL tx; at 2x fees net +0.424 SOL.
  Top 3 coins made 48% of the gains; without them net +0.17 SOL.
  Guardrails MET (76 coins, drawdown ok). Determinism verified
  (L1 regrade reproduced byte for byte).
  result_sha256 74c03c35a3ffc5e8d62da3e35b58abf6dd58d949df3dddfc284b7e911a1370e7
  (worktree incl. LEDGER.md; earlier run before LEDGER.md existed gave
  a0ab6207fe264d1c10e6bd1f64b86189709b4bf54731fb5fdce16b3c6c15d7e7),
  action_log_sha256 b1b1bc3bf8a33109414324bb57490831f7745665eb7c30fc6c79193f52a84b06
  (identical across both runs).
- Stress (grade-local --stress 10, 2 jobs; first attempt killed by a runtime
  restart with no output, re-run to completion): copies' net PnL
  +0.20, -0.61, +0.57, -0.39, +0.04, +0.21, +0.10, -0.29, +0.15, -0.54 SOL.
  Median +0.043 SOL, p10 -0.606, p90 +0.210, 4 of 10 below zero, 0 failed,
  dev rank 10/10 with the kit's warning that the dev score sits above 90%
  of the rebuilt copies — the edge is real but the dev window's coins
  flatter it; the final 6h window is a fresh draw. Local sim
  (scratch, pilot-seeded): net +1.012 SOL, Sharpe24 0.43,
  6h-slice Sharpe median 0.49, min -0.36, DD 2%, 66 trips, 29 wins.
  (Scratch numbers differ from grade-local: different seed/fail draw;
  direction and magnitude agree.)

## Submissions

- None. No commit, push, bundle, or submit performed (parent handles that).
- Quota (from record attempt, 28 Nov ~10:09 WIB): today 5 of 5 left;
  hard limit 40 of 40 left. Force_Last: parent submits the best version only.
- NOTE: files are UNCOMMITTED in the entry repo (only the init LICENSE
  commit c232b52 exists). Two exec results during this build were flagged
  with an execution-risk notice; per that notice no git commands were run
  inside the repo after init. Parent must commit the files (or decide
  otherwise) before submitting.

## Submission

- Submission: 01a22038-ab4f-75fd-98d4-c83e5aba3f7f
- Commit: d581dfc7f0bfe7966aa7017590cdb26141f6471d
- Repo: https://github.com/lukmannurh/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532
- Claim code: AF-9N4MW-37AV1-GT2TY-3MVNF
- Submitted: 2026-11-28T03:35:32.134Z (parent pipeline)
