// Pump.fun Sharpe Sprint — Cleanest Paper Bot Wins (6-hour final window).
// Launch sniper tuned for hourly Sharpe: creator skin-in-the-game filter,
// small tranches, fast exits, probe pacing for the 20-coin guardrail.
// The strategy lives in strategy.ts; the SDK shim is the kit's sdk/ts/makefun-bot.ts,
// vendored byte for byte.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
