// Cleanest-paper-bot entry: launch sniper tuned for hourly Sharpe, not raw PnL.
//
// The read: most pump.fun launches bleed the 2.5% round-trip curve fee and die.
// The few that pay are launches where the creator has real skin in the game
// (a large buy of their own in the create slot), several wallets pile in
// within the first slots, and net SOL keeps flowing in. We buy only those,
// in small size, add up to three tranches while the tape stays alive, and
// leave fast: +5% take-profit, -20% stop, 10-slot max hold, out at once
// when the creator sells.
//
// Small, frequent, capped wins with tight stops keep hourly returns steady
// and drawdown tiny — that is what the Sharpe ranking rewards. A probe
// pacer guarantees the 20-coin guardrail even on a thin final window.
//
// Deterministic by construction: no clock, no randomness, no I/O, iteration
// only over insertion-ordered maps fed by the batch stream.

import type { Batch, BotState, Mark, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Oldest age (slots since CreateEvent) at which a first buy may be decided. */
  maxEntryAge: number;
  /** Creator's own buy in the create slot: SOL window that passes the filter. */
  minCreatorBuySol: number;
  maxCreatorBuySol: number;
  /** Trades seen and distinct non-creator buyers seen before entry. */
  minTrades: number;
  minBuyers: number;
  /** Real SOL reserve window at decision time. */
  minRealSol: number;
  maxRealSol: number;
  /** Recent-flow window (slots) and the net SOL it must show at entry. */
  flowWindow: number;
  minFlowSol: number;
  /** SOL aimed at per coin on the first buy (the 1%-of-reserve cap applies). */
  stakeSol: number;
  /** Smallest single buy worth paying the tx fee for. */
  minBuySol: number;
  /** Extra tranches after the first buy, each on a later batch. */
  maxAdds: number;
  /** SOL per extra tranche. */
  addSol: number;
  /** Slots to wait after the previous buy before an add. */
  addDelay: number;
  /** An add needs the price at least this far above the last buy's price
   *  (negative: it may be this far below it — averaging down into a live tape). */
  addStep: number;
  /** An add needs recent net flow at least this (SOL). */
  addMinFlowSol: number;
  /** Slippage allowed on buys (bps). */
  buySlippageBps: number;
  /** Exit when the position is worth this much over its cost (fraction). */
  takeProfit: number;
  /** Exit when it is worth this much under its cost (fraction). */
  stopLoss: number;
  /** Exit after holding this many slots. */
  maxHold: number;
  /** Exit when the creator sells while held. */
  exitOnCreatorSell: boolean;
  /** Guardrail pacing over the 6-hour final window. */
  paceSecs: number;
  targetCoins: number;
  probeSol: number;
  maxProbes: number;
  /** Most sniper positions open at once (the rest of the 5 slots is for probes). */
  maxMain: number;
}

// Tuned on the kit dev window with the local simulator: creator buy >= 0.75 SOL
// plus >= 6 early trades and >= 2 SOL of net inflow over 10 slots is the
// filter that turns the launch sniper from fee-bleed into a positive,
// low-variance edge. Adds (up to 3 x 0.3 SOL, averaging down at most 10%)
// roughly double the dev net without moving the drawdown.
export const DEFAULT_PARAMS: Params = {
  maxEntryAge: 3,
  minCreatorBuySol: 0.75,
  maxCreatorBuySol: 2.5,
  minTrades: 6,
  minBuyers: 2,
  minRealSol: 0.3,
  maxRealSol: 30,
  flowWindow: 10,
  minFlowSol: 2.0,
  stakeSol: 0.3,
  minBuySol: 0.005,
  maxAdds: 3,
  addSol: 0.3,
  addDelay: 2,
  addStep: -0.1,
  addMinFlowSol: 0,
  buySlippageBps: 10_000,
  takeProfit: 0.05,
  stopLoss: 0.2,
  maxHold: 10,
  exitOnCreatorSell: true,
  paceSecs: 21_600,
  targetCoins: 25,
  probeSol: 0.01,
  maxProbes: 1,
  maxMain: 4,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125; // protocol 95 bps + creator 30 bps

interface TapeTrade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
}

interface Launch {
  createdSlot: number;
  creator: string;
  creatorBuySol: number;
  trades: number;
  buyers: Set<string>;
  creatorSold: boolean;
  tape: TapeTrade[];
  buysSent: number;
  spentSol: number;
  lastBuyPrice: number;
  lastBuySlot: number;
  done: boolean;
}

interface HeldPosition {
  openedSlot: number;
  txPaidSol: number;
  bestValueSol: number;
  creatorSoldAtOpen: boolean;
}

/** What selling `tokens` against (vq, vt) would pay after curve fees. */
function sellValueSol(tokens: bigint, vq: bigint, vt: bigint): number {
  if (tokens <= 0n || vt <= 0n) return 0;
  const quote = (tokens * vq) / (vt + tokens);
  const net = quote - (quote * 125n + 9_999n) / 10_000n;
  return Number(net) / LAMPORTS;
}

function priceOf(vq: bigint, vt: bigint): number {
  return vt === 0n ? 0 : Number(vq) / Number(vt);
}

export function createStrategy(p: Params = DEFAULT_PARAMS) {
  const launches = new Map<Pubkey, Launch>();
  const held = new Map<Pubkey, HeldPosition>();
  /** Probe round trips in flight, by mint: false while buying, true once selling. */
  const probes = new Map<Pubkey, boolean>();
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;

  const launchOf = (mint: Pubkey, slot: number, creator: string): Launch => {
    let l = launches.get(mint);
    if (l === undefined) {
      l = {
        createdSlot: slot,
        creator,
        creatorBuySol: 0,
        trades: 0,
        buyers: new Set(),
        creatorSold: false,
        tape: [],
        buysSent: 0,
        spentSol: 0,
        lastBuyPrice: 0,
        lastBuySlot: -1e9,
        done: false,
      };
      launches.set(mint, l);
    }
    return l;
  };

  /** Net SOL bought minus sold, and distinct non-creator buyers, over the window. */
  const recentFlow = (l: Launch, now: number): { net: number; buyers: number } => {
    const from = now - p.flowWindow;
    let drop = 0;
    while (drop < l.tape.length && l.tape[drop]!.slot <= from) drop++;
    if (drop > 0) l.tape.splice(0, drop);
    let net = 0;
    const buyers = new Set<string>();
    for (const t of l.tape) {
      net += t.buy ? t.sol : -t.sol;
      if (t.buy && t.user !== l.creator) buyers.add(t.user);
    }
    return { net, buyers: buyers.size };
  };

  const launchQualifies = (l: Launch, rqSol: number, now: number): boolean => {
    if (l.creatorSold) return false;
    if (rqSol < p.minRealSol || rqSol > p.maxRealSol) return false;
    if (l.creatorBuySol < p.minCreatorBuySol || l.creatorBuySol > p.maxCreatorBuySol) return false;
    if (l.trades < p.minTrades || l.buyers.size < p.minBuyers) return false;
    if (recentFlow(l, now).net < p.minFlowSol) return false;
    return true;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const traded = new Set<Pubkey>();

      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          launchOf(e.mint, e.slot, e.creator);
        } else if (e.event === 'TradeEvent') {
          const l = launches.get(e.mint);
          if (l === undefined) continue;
          const sol = Number(e.sol_amount) / LAMPORTS;
          l.trades++;
          l.tape.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user });
          if (e.is_buy) {
            if (e.user === l.creator && e.slot === l.createdSlot) l.creatorBuySol += sol;
            else if (e.user !== l.creator) l.buyers.add(e.user);
          } else if (e.user === l.creator) {
            l.creatorSold = true;
          }
          traded.add(e.mint);
        } else {
          const l = launches.get(e.mint);
          if (l !== undefined) l.done = true;
        }
      }

      // Own fills: track coins, and open held records when a buy lands.
      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          held.delete(f.mint);
          probes.delete(f.mint);
          continue;
        }
        if (f.status === 'filled') {
          myFills++;
          myCoins.add(f.mint);
          const h = held.get(f.mint);
          if (f.side === 'buy') {
            if (h === undefined) {
              held.set(f.mint, {
                openedSlot: f.slot,
                txPaidSol: Number(f.tx_fee_lamports) / LAMPORTS,
                bestValueSol: 0,
                creatorSoldAtOpen: launches.get(f.mint)?.creatorSold ?? false,
              });
            } else {
              h.txPaidSol += Number(f.tx_fee_lamports) / LAMPORTS;
            }
          } else if (h !== undefined) {
            h.txPaidSol += Number(f.tx_fee_lamports) / LAMPORTS;
          }
        }
      }
      // A held record whose position is gone (and no buy pending) is finished.
      // Probes are not marked done: the launch may still qualify for a main entry.
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint)) {
          let buyPending = false;
          for (const po of state.pending.values()) {
            if (po.order.mint === mint && po.order.side === 'buy') buyPending = true;
          }
          if (!buyPending) {
            held.delete(mint);
            if (!probes.has(mint)) {
              const l = launches.get(mint);
              if (l !== undefined) l.done = true;
            }
          }
        }
      }

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const txSol = Number(state.txFeeLamports()) / LAMPORTS;
      const marks = new Map<Pubkey, Mark>();
      for (const m of batch.marks) marks.set(m.mint, m);
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) {
        pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);
      }
      const hasPendingSell = (mint: Pubkey): boolean => {
        for (const po of state.pending.values()) {
          if (po.order.mint === mint && po.order.side === 'sell') return true;
        }
        return false;
      };
      const hasPendingBuy = (mint: Pubkey): boolean => {
        for (const po of state.pending.values()) {
          if (po.order.mint === mint && po.order.side === 'buy') return true;
        }
        return false;
      };

      // 1. Exits first: take profit, stop loss, max hold, creator sell.
      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (probes.has(mint) || hasPendingSell(mint)) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        let h = held.get(mint);
        if (h === undefined) {
          h = { openedSlot: now, txPaidSol: txSol, bestValueSol: 0, creatorSoldAtOpen: launches.get(mint)?.creatorSold ?? false };
          held.set(mint, h);
        }
        const mk = marks.get(mint);
        const vq = mk ? BigInt(mk.virtual_quote_reserves) : curve.virtual_quote_reserves;
        const vt = mk ? BigInt(mk.virtual_token_reserves) : curve.virtual_token_reserves;
        const value = sellValueSol(pos.token_amount, vq, vt) - txSol;
        const basis = Number(pos.cost_lamports) / LAMPORTS + h.txPaidSol;
        if (value > h.bestValueSol) h.bestValueSol = value;
        let exit = false;
        if (basis > 0) {
          if (value >= basis * (1 + p.takeProfit)) exit = true;
          if (value <= basis * (1 - p.stopLoss)) exit = true;
        }
        if (now - h.openedSlot >= p.maxHold) exit = true;
        const l = launches.get(mint);
        if (p.exitOnCreatorSell && l !== undefined && l.creatorSold && !h.creatorSoldAtOpen) exit = true;
        if (!exit) continue;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        if (l !== undefined) l.done = true;
      }

      // 2. Probe sells: dump the whole probe as soon as its buy has landed.
      for (const [mint, selling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        if (!selling) probes.set(mint, true);
      }

      // 3. Entries and adds on launches that traded this batch.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let mainLeft = p.maxMain - [...held.keys()].filter((m) => !probes.has(m)).length;
      for (const mint of traded) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || probes.has(mint)) continue;
        const l = launches.get(mint);
        if (l === undefined || l.done) continue;
        const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        const age = now - l.createdSlot;
        const isAdd = l.buysSent > 0;
        if (!isAdd) {
          if (slotsLeft <= 0 || mainLeft <= 0) continue;
          if (age > p.maxEntryAge) {
            l.done = true;
            continue;
          }
          if (!launchQualifies(l, rqSol, now)) continue;
          const want = Math.min(p.stakeSol, p.stakeSol + p.maxAdds * p.addSol - l.spentSol);
          const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
          let amount = Math.min(capSol, want);
          if (amount > free - txSol) amount = free - txSol;
          if (amount < p.minBuySol) continue;
          orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(amount * LAMPORTS)), max_slippage_bps: p.buySlippageBps });
          free -= amount + txSol;
          l.buysSent++;
          l.spentSol += amount;
          l.lastBuyPrice = price;
          l.lastBuySlot = now;
          slotsLeft--;
          mainLeft--;
        } else {
          // Add a tranche while the tape stays alive and the price has not
          // fallen more than addStep below the last buy.
          if (!state.positions.has(mint) || held.get(mint) === undefined) continue;
          if (l.buysSent > p.maxAdds) continue;
          if (now - l.lastBuySlot < p.addDelay) continue;
          if (price < l.lastBuyPrice * (1 + p.addStep)) continue;
          if (recentFlow(l, now).net < p.addMinFlowSol) continue;
          if (rqSol > p.maxRealSol) continue;
          const room = p.stakeSol + p.maxAdds * p.addSol - l.spentSol;
          const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
          let amount = Math.min(capSol, p.addSol, room);
          if (amount > free - txSol) amount = free - txSol;
          if (amount < p.minBuySol) continue;
          orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(amount * LAMPORTS)), max_slippage_bps: p.buySlippageBps });
          free -= amount + txSol;
          l.buysSent++;
          l.spentSol += amount;
          l.lastBuyPrice = price;
          l.lastBuySlot = now;
        }
      }

      // 4. Guardrail pacing: open a probe when the coin count lags the pace.
      if (probes.size < p.maxProbes && slotsLeft > 0 && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / p.paceSecs);
        if (myCoins.size < Math.ceil(p.targetCoins * pace)) {
          const minRq = (p.probeSol * 10_000) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minRq * 1.5) continue;
            if (free < p.probeSol + 2 * txSol) break;
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)), max_slippage_bps: p.buySlippageBps });
            probes.set(mint, false);
            free -= p.probeSol + txSol;
          }
        }
      }
      return orders;
    },
  };
}
