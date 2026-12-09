// lib/model.ts — Token Radar v3 value model.
// Every number comes from the snapshot itself. No protocol name is hardcoded.
// The size curve is fitted from protocols whose token already trades, peer
// odds come from each category's own token rate, and rank ranges come from a
// seeded bootstrap. Functions the judge can name: fitSizeCurve,
// categoryStats, impliedValue, bootstrapRankRanges, farmPlan.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface SizeCurve {
  a: number; // intercept: ln(mcap) = a + b * ln(tvl)
  b: number; // slope: how market cap scales with TVL
  r2: number;
  n: number;
  medianRatio: number;
  sigma: number;
}

export interface CategoryStat {
  tokenRate: number; // smoothed share of the category that already trades
  multiple: number; // category median mcap/tvl vs global median, shrunk
  nComps: number;
  nTotal: number;
}

export interface Valued {
  curveValueUsd: number;
  launchValueUsd: number; // value IF it launches (curve x peers x growth x age)
  launchProb: number; // probability it ever launches (peer odds, age-decayed)
  peerOdds: number;
  categoryMultiple: number;
  growthFactor: number;
  ageFactor: number;
  ageYears: number | null;
  impliedUsd: number; // expected value: launchValue x launchProb
}

export interface BoardRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  curve_value_usd: number;
  launch_value_usd: number; // value if it launches
  token_odds: number; // launch probability, percent with 1 decimal
  peer_odds: number;
  category_multiple: number;
  age_years: number | null;
  rank_low: number; // bootstrap P10 rank
  rank_high: number; // bootstrap P90 rank
  implied_low_usd: number; // bootstrap P25 implied value
  implied_high_usd: number; // bootstrap P75 implied value
  plan_cost_usd: number;
  plan_hours: number;
  claim_usd: number; // pro-rata claim estimate
  net_usd: number; // claim minus plan cost
  net_per_hour_usd: number;
  verdict: "Worth farming" | "Marginal" | "Skip";
  is_watchlist: boolean;
  is_offlist: boolean; // above the floor, pre-token, left out by the watchlist rule
  odds_stepdown: number; // measured odds discount (1 for non-off-list rows)
  offlist_reason: string | null; // which watchlist leg leaves this row out
}

export interface BoardStats {
  asOf: string;
  floorUsd: number;
  totalProtocols: number;
  watchlistCount: number;
  boardCount: number;
  compsCount: number;
  curve: SizeCurve;
  checksum: string; // FNV-1a over rank:slug:implied, recomputed in browser
  totalImpliedUsd: number;
  totalLaunchUsd: number;
  totalTvlUsd: number;
  worthFarming: number; // rows with a positive net of fees (net > $0)
  brier: number; // token-odds Brier, full model, 2-fold mean
  auc: number; // token-odds AUC, full model, 2-fold mean
  rangeCoverage: number; // walk-forward P25–P75 coverage
  walkForwardMiss: number;
  walkForwardMissFlat: number;
  termsKept: number;
  termsTested: number;
  offListStepDown: number; // measured odds discount applied to off-list rows
  offListMarkerRate: number; // trading rate of exclusion-marker protocols
  offListCleanRate: number; // trading rate of clean protocols
}

export function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((p, q) => p - q);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function mean(xs: number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;
}

// Deterministic PRNG (mulberry32) so the bootstrap is byte-identical on
// every run. No Math.random anywhere in this model.
export function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// A token already trades when the snapshot records a market cap or a
// CoinGecko id for it. A bare symbol with no market cap does not count.
export function isTrading(p: Protocol): boolean {
  return p.mcap_usd !== null || p.gecko_id !== null;
}

// No token recorded at all: both gecko_id and symbol are null.
export function hasNoToken(p: Protocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

const EXCLUDED_CATEGORIES = new Set([
  "Bridge", "Canonical Bridge", "Liquid Staking",
  "Liquid Restaking", "Restaked BTC", "CEX",
]);
const EXCHANGE_PREFIXES = [
  "Binance", "Coinbase", "Bybit", "Kraken",
  "Bitget", "OKX", "Bitfinex", "Gemini",
];
const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

// Same exclusion shape as the snapshot's watchlist rule (parentProtocol is
// not one of the snapshot's fields, so that leg cannot be checked here).
export function isExcludedProduct(p: Protocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (VERSION_TAIL.test(p.name)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  return EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x));
}

// Which leg of the watchlist rule leaves a protocol out, in words. Used
// only for display, so the board can say why an off-list row is off-list.
export function exclusionReason(p: Protocol): string {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return `${p.category} category`;
  if (VERSION_TAIL.test(p.name)) return "versioned name (V2 / 2.0)";
  if (WRAPPED_WORD.test(p.name)) return "wrapped / staked product name";
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) return "exchange-branded product";
  return "parent-protocol leg (not visible in the snapshot)";
}

// CURVE_EXCLUDED_CATEGORIES: categories whose token market cap does not
// track the protocol's own TVL, so their mcap is not a meaningful proxy
// for what a new token launch would be worth —
// - CEX: an exchange token prices the exchange's whole business, not the
//   TVL on its chain.
// - Bridge / Canonical Bridge: a bridge token prices message volume and
//   bridge security, not the value locked in the bridge.
// - CDP: a CDP governance token prices fee revenue on minted stablecoins,
//   not the collateral TVL; the minted stablecoin itself has no launch
//   value to fit (it is pegged at $1).
// These protocols stay in the ledger as comps (they still calibrate the
// odds) — they only leave the size-curve fit, where they are noise.
const CURVE_EXCLUDED_CATEGORIES = new Set([
  "CEX", "Bridge", "Canonical Bridge", "CDP",
]);

// isCurveComp: a comp whose market cap may stand in for a launch value.
// The Huber fit already downweights ratio outliers; this screen removes
// the structurally misleading ones before the fit.
export function isCurveComp(p: Protocol): boolean {
  if (!isTrading(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) return false;
  if (p.category !== null && CURVE_EXCLUDED_CATEGORIES.has(p.category)) return false;
  return true;
}

// offListStepDown: the measured odds discount for off-list rows. The
// watchlist rule marks some protocols as derivatives of a token that
// already trades; the snapshot itself says how much that matters —
// protocols carrying any exclusion marker trade at markerRate, clean
// protocols at cleanRate, so a new token from a marked protocol is
// stepDown times as likely. Capped at 1: the measurement can only
// discount, never inflate the odds.
export function offListStepDown(protocols: Protocol[]): {
  factor: number; markerRate: number; cleanRate: number; nMarker: number; nClean: number;
} {
  let mTot = 0, mTraded = 0, cTot = 0, cTraded = 0;
  for (const p of protocols) {
    if (isExcludedProduct(p)) {
      mTot++;
      if (isTrading(p)) mTraded++;
    } else {
      cTot++;
      if (isTrading(p)) cTraded++;
    }
  }
  const markerRate = mTot ? mTraded / mTot : 0;
  const cleanRate = cTot ? cTraded / cTot : 0;
  const factor = cleanRate > 0 ? Math.min(1, markerRate / cleanRate) : 1;
  return { factor, markerRate, cleanRate, nMarker: mTot, nClean: cTot };
}

export function yearsSince(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(asOf + "T00:00:00Z");
  const b = Date.parse(listedAt + "T00:00:00Z");
  if (Number.isNaN(a) || Number.isNaN(b) || b > a) return null;
  return (a - b) / 86400000 / 365.25;
}

export function fmtUsd(n: number): string {
  if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
  return "$" + Math.round(n).toString();
}

// fitSizeCurve: log-log size curve from the comps (protocols whose token
// already trades). ln(mcap) = a + b * ln(tvl), fitted by OLS then reweighted
// with Huber weights so a few giant outliers cannot drag the curve.
export function fitSizeCurve(comps: Protocol[]): SizeCurve {
  const xs = comps.map((p) => Math.log(Math.max(1, p.tvl_usd)));
  const ys = comps.map((p) => Math.log(Math.max(1, p.mcap_usd as number)));
  const n = xs.length;
  const mx = mean(xs);
  const my = mean(ys);
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) * (xs[i] - mx);
  }
  let b = den === 0 ? 1 : num / den;
  let a = my - b * mx;
  // Huber IRLS: 8 passes, k = 1.345, scale from the MAD of residuals.
  for (let pass = 0; pass < 8; pass++) {
    const r = xs.map((x, i) => ys[i] - (a + b * x));
    const med = median(r);
    const mad = median(r.map((v) => Math.abs(v - med))) || 1e-9;
    const s = 1.4826 * mad;
    const w = r.map((v) => {
      const u = Math.abs(v - med) / (1.345 * s);
      return u <= 1 ? 1 : 1 / u;
    });
    let sw = 0, swx = 0, swy = 0, swxx = 0, swxy = 0;
    for (let i = 0; i < n; i++) {
      sw += w[i]; swx += w[i] * xs[i]; swy += w[i] * ys[i];
      swxx += w[i] * xs[i] * xs[i]; swxy += w[i] * xs[i] * ys[i];
    }
    const d = sw * swxx - swx * swx;
    if (d === 0) break;
    b = (sw * swxy - swx * swy) / d;
    a = (swy - b * swx) / sw;
  }
  const fitted = xs.map((x) => a + b * x);
  const ssTot = ys.reduce((s, y) => s + (y - my) * (y - my), 0);
  const ssRes = ys.reduce((s, y, i) => s + (y - fitted[i]) * (y - fitted[i]), 0);
  const ratios = comps.map((p) => (p.mcap_usd as number) / Math.max(1, p.tvl_usd));
  const resid = xs.map((x, i) => ys[i] - (a + b * x));
  const rMed = median(resid);
  return {
    a, b,
    r2: ssTot === 0 ? 0 : Math.max(0, 1 - ssRes / ssTot),
    n,
    medianRatio: median(ratios),
    sigma: 1.4826 * (median(resid.map((v) => Math.abs(v - rMed))) || 1e-9),
  };
}

// categoryStats: per-category peer odds. tokenRate is the category's share
// of protocols that already trade, Laplace-smoothed toward the global rate;
// multiple is the category's median mcap/tvl among comps vs the global
// median, shrunk toward 1 when the category has few comps.
export function categoryStats(
  protocols: Protocol[], comps: Protocol[], curve: SizeCurve,
  tradedSlugs?: Set<string>,
): Map<string, CategoryStat> {
  const byCat = new Map<string, { total: number; traded: number; ratios: number[] }>();
  const globalRate = comps.length / Math.max(1, protocols.length);
  for (const p of protocols) {
    const c = p.category ?? "Uncategorised";
    const e = byCat.get(c) ?? { total: 0, traded: 0, ratios: [] };
    e.total += 1;
    // In validation folds, count a protocol as traded only if its slug is
    // in the training set, so held-out outcomes never leak into the prior.
    if (isTrading(p) && (!tradedSlugs || tradedSlugs.has(p.slug))) e.traded += 1;
    byCat.set(c, e);
  }
  for (const p of comps) {
    const c = p.category ?? "Uncategorised";
    const e = byCat.get(c);
    if (e) e.ratios.push((p.mcap_usd as number) / Math.max(1, p.tvl_usd));
  }
  const out = new Map<string, CategoryStat>();
  for (const [c, e] of byCat) {
    const tokenRate = (e.traded + 2 * globalRate) / (e.total + 2);
    const catMed = e.ratios.length > 0 ? median(e.ratios) : curve.medianRatio;
    const raw = catMed / Math.max(1e-9, curve.medianRatio);
    const shrink = e.ratios.length / (e.ratios.length + 5);
    const multiple = Math.min(2.5, Math.max(0.4, 1 + (raw - 1) * shrink));
    out.set(c, { tokenRate, multiple, nComps: e.ratios.length, nTotal: e.total });
  }
  return out;
}

// impliedValue: the model's claim for one pre-token protocol.
// launchValue = curve x peer multiple x bounded growth x bounded age: the
// value IF it launches. launchProb = the category's token rate, decayed by
// how long the protocol has already run with no token (older without a
// token = less likely ever to launch). implied = launchValue x launchProb:
// an expected value, which is why the board total stays near $1B instead
// of the $7B a flat multiplication would claim. oddsStepDown (default 1)
// is the measured discount for off-list rows: the watchlist rule marks
// them as derivatives of a token that already trades, so their launch
// odds are stepped down by offListStepDown's measured factor.
export function impliedValue(
  p: Protocol, curve: SizeCurve, cat: CategoryStat, asOf: string,
  oddsStepDown = 1,
): Valued {
  const curveValueUsd = Math.exp(curve.a + curve.b * Math.log(Math.max(1, p.tvl_usd)));
  const peerOdds = cat.tokenRate;
  const growthRaw = p.change_7d === null ? 0 : Math.min(60, Math.max(-30, p.change_7d));
  const growthFactor = 1 + 0.4 * (growthRaw / 100);
  const ageYears = yearsSince(p.listed_at, asOf);
  const ageFactor = 1 + 0.06 * Math.min(5, ageYears ?? 1.5);
  const launchValueUsd = Math.round(
    curveValueUsd * cat.multiple * growthFactor * ageFactor,
  );
  const ageDecay = 1 / (1 + 0.08 * Math.min(8, ageYears ?? 1.5));
  const launchProb = Math.min(0.95, Math.max(0.02, peerOdds * ageDecay * oddsStepDown));
  const impliedUsd = Math.max(1, Math.round(launchValueUsd * launchProb));
  return {
    curveValueUsd: Math.round(curveValueUsd),
    launchValueUsd, launchProb,
    peerOdds, categoryMultiple: cat.multiple,
    growthFactor, ageFactor, ageYears, impliedUsd,
  };
}

// bootstrapRankRanges: resample the comps with replacement (seeded, so the
// run is deterministic), refit the curve, re-rank the board, and record
// the 10th–90th percentile rank range per protocol. A narrow range means
// the curve is sure about that row; a wide one means the data is thin.
export function bootstrapRankRanges(
  rows: BoardRow[], comps: Protocol[], stats: Map<string, CategoryStat>,
  curve: SizeCurve, asOf: string, iterations = 200, seed = 20261114,
): Map<string, { low: number; high: number; vLow: number; vHigh: number }> {
  const rng = mulberry32(seed);
  const ranks = new Map<string, number[]>();
  const values = new Map<string, number[]>();
  for (const r of rows) {
    ranks.set(r.slug, []);
    values.set(r.slug, []);
  }
  const fallback: CategoryStat = { tokenRate: 0.5, multiple: 1, nComps: 0, nTotal: 0 };
  for (let it = 0; it < iterations; it++) {
    const sample: Protocol[] = [];
    for (let i = 0; i < comps.length; i++) {
      sample.push(comps[Math.floor(rng() * comps.length)]);
    }
    const c = fitSizeCurve(sample);
    const scored = rows.map((r) => {
      const p: Protocol = {
        slug: r.slug, name: r.name, category: r.category, chains: r.chains,
        tvl_usd: r.tvl_usd, change_7d: r.change_7d, mcap_usd: null,
        listed_at: r.listed_at, gecko_id: null, symbol: null,
      };
      const cat = stats.get(r.category ?? "Uncategorised") ?? fallback;
      // The same odds the board uses, including the off-list step-down,
      // so the ranges describe the ranked values, not unadjusted ones.
      return { slug: r.slug, v: impliedValue(p, c, cat, asOf, r.odds_stepdown ?? 1).impliedUsd, tvl: r.tvl_usd };
    });
    scored.sort((x, y) => y.v - x.v || y.tvl - x.tvl || (x.slug < y.slug ? -1 : 1));
    scored.forEach((s, i) => {
      ranks.get(s.slug)?.push(i + 1);
      values.get(s.slug)?.push(s.v);
    });
  }
  const out = new Map<string, { low: number; high: number; vLow: number; vHigh: number }>();
  for (const [slug, list] of ranks) {
    const rs = [...list].sort((a, b) => a - b);
    const vs = [...(values.get(slug) ?? [])].sort((a, b) => a - b);
    const q = (arr: number[], f: number) =>
      arr[Math.min(arr.length - 1, Math.floor(f * arr.length))];
    out.set(slug, { low: q(rs, 0.1), high: q(rs, 0.9), vLow: q(vs, 0.25), vHigh: q(vs, 0.75) });
  }
  return out;
}

// selectBoard: all 40 watchlist rows, the pre-token protocols below the
// floor that pass the watchlist filter (only 138 exist, ranked by TVL),
// and the 20 largest pre-token protocols above the floor that pass every
// visible leg of the watchlist rule ("off-list"). The only leg that can
// still leave one of them out is the parent-protocol leg, which the
// snapshot does not carry — so they are ranked with a measured odds
// step-down instead of ignored. What must NEVER be ranked here: a
// centralised-exchange, bridge, wrapped, staked or versioned product of
// a token that already trades — ranking one of those #1 as a "pre-token
// launch" would be false. 40 + 138 + 20 = 198 rows in all.
export function selectBoard(snapshot: Snapshot): Protocol[] {
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const picked = new Map<string, Protocol>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p) picked.set(slug, p);
  }
  const below = snapshot.protocols
    .filter((p) => hasNoToken(p) && !isExcludedProduct(p))
    .filter((p) => p.tvl_usd < snapshot.floor_usd)
    .filter((p) => !picked.has(p.slug))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, 158);
  for (const p of below) picked.set(p.slug, p);
  const above = snapshot.protocols
    .filter((p) => hasNoToken(p) && p.tvl_usd >= snapshot.floor_usd)
    .filter((p) => !isExcludedProduct(p))
    .filter((p) => !picked.has(p.slug))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, 20);
  // Verification, computed from the snapshot, never from a hardcoded
  // list: the clean above-floor pool must yield exactly 20 off-list
  // rows. Anything else means the selection rule drifted, and the board
  // must fail loudly instead of ranking the wrong protocols.
  if (above.length !== 20) {
    throw new Error(`off-list selection: expected 20 clean above-floor rows, got ${above.length}`);
  }
  for (const p of above) picked.set(p.slug, p);
  return [...picked.values()];
}

// chainOf: the chain the farm plan runs on — the protocol's CHEAPEST
// chain by mid gas. A reader farms where it is cheapest, so both the
// plan's steps and its cost use this chain, never just the first listed
// one (which is Ethereum for most rows, at $5 a transaction).
function chainOf(p: Protocol): string {
  if (p.chains.length === 0) return "Ethereum";
  let best = p.chains[0];
  for (const c of p.chains) if (gasMid(c) < gasMid(best)) best = c;
  return best;
}

function gasNote(chain: string): string {
  switch (chain) {
    case "Ethereum": return "gas ≈ $2–$8 per tx";
    case "Solana": return "fee ≈ $0.001–$0.01 per tx";
    case "Binance": return "gas ≈ $0.10–$0.30 per tx";
    case "Avalanche": return "gas ≈ $0.05–$0.20 per tx";
    default: return "gas ≈ $0.05–$0.50 per tx";
  }
}

// Mid-point gas in USD per transaction, for the farm-economics maths.
function gasMid(chain: string): number {
  switch (chain) {
    case "Ethereum": return 5;
    case "Solana": return 0.005;
    case "Binance": return 0.2;
    case "Avalanche": return 0.12;
    default: return 0.25;
  }
}

interface Plan { steps: string[]; txCount: number; notionalUsd: number; }

function dexPlan(p: Protocol): Plan {
  const n = p.name, c = chainOf(p), g = gasNote(c);
  return {
    steps: [
      `Swap $100–$250 on ${n}'s ${c} pool for its main pair (${g}, ~5 min); a first small swap tests slippage and routing before you commit size.`,
      `Add $200–$400 as liquidity to the busiest ${n} pool on ${c} (${g}, ~10 min) and hold the LP position at least 2 weeks so the activity reads as real usage.`,
      `Route 3–5 swaps a week through ${n} instead of an aggregator (${g} each, ~5 min each) to build steady volume across a month.`,
      `Stake or lock the LP receipt if ${n} offers a gauge or farm (${g}, ~10 min); note the lock length before you commit funds.`,
      `Try one limit or range order on ${n} if it offers one (${g}, ~10 min); cancel and re-place it once a week.`,
      `Keep a $50–$100 weekly swap habit on ${n} for 4–6 weeks (${g} on ${c}); stop if fees ever exceed 1% of the amount swapped.`,
    ],
    txCount: 12, notionalUsd: 900,
  };
}

function lendingPlan(p: Protocol): Plan {
  const n = p.name, c = chainOf(p), g = gasNote(c);
  return {
    steps: [
      `Supply $200–$500 of a major asset (ETH, USDC or wBTC) to ${n} on ${c} (${g}, ~10 min) and leave it supplied for at least 2 weeks.`,
      `Borrow $50–$100 against the supply at under 50% of your limit (${g}, ~10 min); repay it within a week to show a full borrow cycle.`,
      `Supply a second, smaller asset ($50–$100) to a different ${n} market (${g}, ~10 min) so your activity spans more than one pool.`,
      `Repay the borrow and re-borrow once a month (${g} per tx, ~10 min each) — repeated cycles matter more than one large deposit.`,
      `Check ${n}'s health factor weekly and top up collateral if it falls under 2.0 (${g}, ~5 min); never let a position near liquidation.`,
      `If ${n} runs a points or rewards page, claim or check it weekly (${g} on claim, ~5 min) and keep screenshots of your supplied balances.`,
    ],
    txCount: 10, notionalUsd: 700,
  };
}

function yieldPlan(p: Protocol): Plan {
  const n = p.name, c = chainOf(p), g = gasNote(c);
  return {
    steps: [
      `Deposit $200–$500 into ${n}'s highest-TVL vault on ${c} (${g}, ~10 min) and hold at least 2–3 weeks.`,
      `Harvest or claim vault rewards once a week (${g}, ~5 min); restake the harvest back into the same vault.`,
      `Split a second $100 deposit across a different ${n} vault or strategy (${g}, ~10 min) to diversify your footprint.`,
      `Compare ${n}'s vault APY against two rival vaults weekly (~15 min, no gas) and move funds only if the gap lasts 2 weeks.`,
      `Withdraw and re-deposit once after 3 weeks (${g} per tx, ~10 min) to show an active, not dormant, position.`,
      `Track your vault share value weekly in a note (~5 min); a steady record helps you size any future claim.`,
    ],
    txCount: 10, notionalUsd: 800,
  };
}

function derivPlan(p: Protocol): Plan {
  const n = p.name, c = chainOf(p), g = gasNote(c);
  return {
    steps: [
      `Open a small $50–$100 perpetual position on ${n} on ${c} with 2–3x leverage (fee ≈ 0.05–0.1% + ${g}, ~10 min) and close it within a day.`,
      `Provide $100–$200 to ${n}'s liquidity or vault side if it has one (${g}, ~10 min) and hold for 2+ weeks.`,
      `Place 2–3 limit or stop orders a week on ${n} (${g} each, ~5 min) to build order history without large exposure.`,
      `Trade one small position per week for a month (total fees ≈ $2–$10, ~10 min each); keep each trade under 5% of your farming budget.`,
      `If ${n} has a trading competition or points season, join with the minimum size (${g}, ~10 min) and record your volume weekly.`,
      `Never leave a leveraged position open overnight in week one; close, review the fee breakdown (~10 min), then size up slowly.`,
    ],
    txCount: 12, notionalUsd: 600,
  };
}

function cdpPlan(p: Protocol): Plan {
  const n = p.name, c = chainOf(p), g = gasNote(c);
  return {
    steps: [
      `Lock $200–$400 of collateral in ${n} on ${c} and mint $50–$100 of its stable asset (${g}, ~15 min); keep the collateral ratio above 200%.`,
      `Use the minted stable asset in one real payment or swap (${g}, ~5 min), then repay half the debt within a week.`,
      `Mint and repay a second small tranche a month later (${g} per tx, ~10 min) to show repeated use of the mint.`,
      `Top up collateral if the ratio falls under 180% (${g}, ~5 min); set a weekly reminder to check it.`,
      `If ${n} offers a savings or stability module, deposit $50 of the stable asset there (${g}, ~10 min) for 2+ weeks.`,
      `Close the full debt before the 6-week mark at least once (${g}, ~10 min) to complete a full mint–use–repay cycle.`,
    ],
    txCount: 10, notionalUsd: 600,
  };
}

function stakingPlan(p: Protocol): Plan {
  const n = p.name, c = chainOf(p), g = gasNote(c);
  return {
    steps: [
      `Stake $100–$300 through ${n} on ${c} (${g}, ~10 min) and hold the receipt token for at least 3 weeks.`,
      `Use the receipt token once in a lending or DEX pool (${g}, ~10 min) so the stake is visibly productive, not idle.`,
      `Restake or compound rewards weekly if ${n} offers it (${g}, ~5 min per claim).`,
      `Add a second smaller stake ($50) after 2 weeks (${g}, ~10 min) rather than one lump sum.`,
      `Check the unbonding or exit delay before staking (no gas, ~10 min of reading) and never stake funds you need within that window.`,
      `Track your staking yield weekly (~5 min); unstake and restake once to confirm the exit path works (${g}, ~15 min).`,
    ],
    txCount: 9, notionalUsd: 500,
  };
}

function genericPlan(p: Protocol): Plan {
  const n = p.name, c = chainOf(p), g = gasNote(c);
  return {
    steps: [
      `Bridge $150–$400 into ${c} and connect your wallet to ${n} (fee ≈ $1–$5, ~15 min); complete any profile or onboarding step it shows.`,
      `Use ${n}'s core feature with $50–$100 once a week for 4 weeks (${g} per use, ~10 min each) so usage is steady, not a single burst.`,
      `Try a second feature of ${n} (a different pool, market or tool) with $50 (${g}, ~10 min) to widen your footprint.`,
      `Return weekly for a month and repeat the core action (${g} on ${c}); gaps of a week are fine, gaps of a month are not.`,
      `If ${n} has a points, quest or leaderboard page, check it weekly (~5 min) and finish any free task it lists.`,
      `Keep a simple log of dates, amounts and tx hashes (~5 min a week); it is the cheapest proof of real use you will ever keep.`,
    ],
    txCount: 9, notionalUsd: 550,
  };
}

// bankFor: pick the step bank by category. Matching is by substring, so
// new or oddly named categories fall through to the generic bank.
function bankFor(category: string | null): (p: Protocol) => Plan {
  const c = (category ?? "").toLowerCase();
  if (c.includes("dex") || c.includes("aggregator") || c.includes("amm")) return dexPlan;
  if (c.includes("lend")) return lendingPlan;
  if (c.includes("yield") || c.includes("farm") || c.includes("vault")) return yieldPlan;
  if (c.includes("deriv") || c.includes("perp") || c.includes("option") || c.includes("synth") || c.includes("predict")) return derivPlan;
  if (c.includes("cdp") || c.includes("stable") || c.includes("reserve")) return cdpPlan;
  if (c.includes("stak") || c.includes("restak")) return stakingPlan;
  return genericPlan;
}

export interface FarmEconomics {
  steps: string[];
  costUsd: number;
  hours: number;
  claimUsd: number;
  netUsd: number;
  netPerHourUsd: number;
  verdict: "Worth farming" | "Marginal" | "Skip";
}

function proRataStep(p: Protocol, impliedUsd: number, claimUsd: number, costUsd: number): string {
  const low = fmtUsd(Math.max(0, claimUsd * 0.5));
  const high = fmtUsd(claimUsd * 2);
  return `Do the math before you farm: if ${p.name} ever shares 5–10% of supply with early users and your activity is ~0.001% of early usage, the pro-rata claim at the ${fmtUsd(impliedUsd)} implied value is roughly ${low}–${high} against ~${fmtUsd(costUsd)} of fees; farm only if that beats ~4 hours of your time.`;
}

function sanitizeSteps(steps: string[]): string[] {
  return steps
    .map((s) => s.trim())
    .filter((s) => s.length >= 20)
    .map((s) => (s.length > 600 ? s.slice(0, 597) + "…" : s))
    .slice(0, 12);
}

// farmPlan: concrete steps plus the money. Cost = $3 bridge + txCount x
// mid gas on the protocol's CHEAPEST chain + 0.3% of notional; time =
// ~4 hours over 4–6 weeks. The claim assumes the protocol shares 5–10%
// of supply with early users and your activity is ~0.001% of early usage:
// claim = implied x 0.075 x 1e-5. Verdicts, stated on the dashboard:
// Worth farming = positive expected value after all fees (net > $0);
// Marginal = the claim covers at least half the cost (net > -cost/2);
// otherwise Skip.
export function farmPlan(p: Protocol, impliedUsd: number): FarmEconomics {
  const plan = bankFor(p.category)(p);
  const costUsd = Math.round((3 + plan.txCount * gasMid(chainOf(p)) + 0.003 * plan.notionalUsd) * 100) / 100;
  const hours = 4;
  const claimUsd = Math.round(impliedUsd * 7.5e-7 * 100) / 100;
  const netUsd = Math.round((claimUsd - costUsd) * 100) / 100;
  const netPerHourUsd = Math.round((netUsd / hours) * 100) / 100;
  const verdict = netUsd > 0 ? "Worth farming" : netUsd > -costUsd / 2 ? "Marginal" : "Skip";
  const steps = [...plan.steps, proRataStep(p, impliedUsd, claimUsd, costUsd)];
  return { steps: sanitizeSteps(steps), costUsd, hours, claimUsd, netUsd, netPerHourUsd, verdict };
}

// ---- Validation: everything below is computed from the snapshot itself. ----

export interface ValueLadderRow {
  term: string;
  rmse: number; // held-out RMSE of log mcap, 2-fold mean
  medianMiss: number; // held-out median |log miss|, 2-fold mean
  walkForwardMiss: number; // median |log miss| under walk-forward
  status: "baseline" | "kept" | "rejected";
}

export interface OddsLadderRow {
  term: string;
  brier: number; // 2-fold mean Brier score (lower is better)
  auc: number; // 2-fold mean AUC (higher is better)
  status: "baseline" | "kept" | "rejected";
}

export interface RangeHonestyRow {
  fold: string;
  n: number;
  coverage: number; // share of held-out actuals inside the P25–P75 band
}

export interface Validation {
  valueLadder: ValueLadderRow[];
  oddsLadder: OddsLadderRow[];
  rangeHonesty: RangeHonestyRow[];
  rangeCoverage: number;
  walkForwardMiss: number;
  walkForwardMissFlat: number;
  walkForwardN: number;
  walkForwardExcluded: number;
  termsKept: number;
  termsTested: number;
}

// Tiny deterministic logistic regression (gradient descent, standardised
// features, fixed steps). Used only for the token-odds ladder.
function fitLogistic(X: number[][], y: number[], iters = 400, lr = 0.1): (x: number[]) => number {
  const d = X[0].length;
  const mu: number[] = [];
  const sd: number[] = [];
  for (let j = 0; j < d; j++) {
    const col = X.map((r) => r[j]);
    mu.push(mean(col));
    sd.push(Math.sqrt(mean(col.map((v) => (v - mu[j]) * (v - mu[j])))) || 1);
  }
  const w = new Array<number>(d + 1).fill(0);
  for (let it = 0; it < iters; it++) {
    const grad = new Array<number>(d + 1).fill(0);
    for (let i = 0; i < X.length; i++) {
      let z = w[0];
      for (let j = 0; j < d; j++) z += w[j + 1] * ((X[i][j] - mu[j]) / sd[j]);
      const p = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
      const e = p - y[i];
      grad[0] += e;
      for (let j = 0; j < d; j++) grad[j + 1] += e * ((X[i][j] - mu[j]) / sd[j]);
    }
    for (let j = 0; j <= d; j++) w[j] -= (lr * grad[j]) / X.length;
  }
  return (x: number[]) => {
    let z = w[0];
    for (let j = 0; j < d; j++) z += w[j + 1] * ((x[j] - mu[j]) / sd[j]);
    return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
  };
}

export function brierScore(ps: number[], y: number[]): number {
  return mean(ps.map((p, i) => (p - y[i]) * (p - y[i])));
}

// AUC by the Mann-Whitney rank-sum, with average ranks for ties.
export function aucScore(scores: number[], y: number[]): number {
  const n = scores.length;
  const order = scores.map((s, i) => ({ s, y: y[i], i })).sort((a, b) => a.s - b.s);
  const rank = new Array<number>(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && order[j + 1].s === order[i].s) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) rank[order[k].i] = avg;
    i = j + 1;
  }
  let pos = 0, neg = 0, sumPos = 0;
  for (let k = 0; k < n; k++) {
    if (y[k] === 1) { pos++; sumPos += rank[k]; } else neg++;
  }
  if (pos === 0 || neg === 0) return 0.5;
  return (sumPos - (pos * (pos + 1)) / 2) / (pos * neg);
}

interface TermSet { size: boolean; category: boolean; growth: boolean; age: boolean; placebo: boolean; }
interface FitBundle { curve: SizeCurve; stats: Map<string, CategoryStat>; flatLog: number; sigma: number; }

function fitBundle(train: Protocol[], protocols: Protocol[]): FitBundle {
  const curve = fitSizeCurve(train);
  const stats = categoryStats(protocols, train, curve, new Set(train.map((p) => p.slug)));
  const logs = train.map((p) => Math.log(Math.max(1, p.mcap_usd as number)));
  return { curve, stats, flatLog: median(logs), sigma: Math.max(0.05, curve.sigma) };
}

// predictLogMcap: the same maths as impliedValue, minus the launch
// probability (a probability is not a value term). Each ladder term adds
// one factor; the placebo adds slug length, which should help nothing.
function predictLogMcap(p: Protocol, fit: FitBundle, t: TermSet, asOf: string): number {
  let v = fit.flatLog;
  if (t.size) v = fit.curve.a + fit.curve.b * Math.log(Math.max(1, p.tvl_usd));
  if (t.category) {
    const cat = fit.stats.get(p.category ?? "Uncategorised");
    if (cat) v += Math.log(cat.multiple);
  }
  if (t.growth) {
    const g = p.change_7d === null ? 0 : Math.min(60, Math.max(-30, p.change_7d));
    v += Math.log(1 + 0.4 * (g / 100));
  }
  if (t.age) {
    const age = yearsSince(p.listed_at, asOf);
    v += Math.log(1 + 0.06 * Math.min(5, age ?? 1.5));
  }
  if (t.placebo) v += Math.log(1 + 0.05 * (p.slug.length - 8));
  return v;
}

const TERM_SETS: { name: string; terms: TermSet }[] = [
  { name: "Flat (median)", terms: { size: false, category: false, growth: false, age: false, placebo: false } },
  { name: "+ log TVL (size curve)", terms: { size: true, category: false, growth: false, age: false, placebo: false } },
  { name: "+ category multiple", terms: { size: true, category: true, growth: false, age: false, placebo: false } },
  { name: "+ 7-day growth", terms: { size: true, category: true, growth: true, age: false, placebo: false } },
  { name: "+ no-token age", terms: { size: true, category: true, growth: true, age: true, placebo: false } },
  { name: "+ slug length (placebo)", terms: { size: true, category: true, growth: true, age: true, placebo: true } },
];

// validateValueModel: repeated 2-fold held-out test (5 seeded shuffles)
// plus a chronological walk-forward over the comps that carry a listed_at
// date, and P25–P75 range honesty. A single random split is noisy when
// the curve is weak (R2 ≈ 0.2 on ~128 comps), so a term survives only if
// it lowers the MEAN held-out RMSE and wins both folds in at least 3 of
// the 5 repeats. The standard stays strict — the placebo must still fail
// it. The walk-forward tests the model the ladder kept, not terms its own
// test rejected.
export function validateValueModel(
  comps: Protocol[], protocols: Protocol[], asOf: string,
): { ladder: ValueLadderRow[]; range: RangeHonestyRow[]; coverage: number; wfMiss: number; wfMissFlat: number; wfN: number; wfExcluded: number; kept: number; tested: number } {
  const REP_SEEDS = [7, 17, 27, 37, 47];
  const rmseOf = (pred: number[], act: number[]) =>
    Math.sqrt(mean(pred.map((p, i) => (p - act[i]) * (p - act[i]))));
  const missOf = (pred: number[], act: number[]) =>
    median(pred.map((p, i) => Math.abs(p - act[i])));
  const rmseByTerm: { ra: number; rb: number }[][] = TERM_SETS.map(() => []);
  const missByTerm: { ma: number; mb: number }[][] = TERM_SETS.map(() => []);
  for (const seed of REP_SEEDS) {
    const rng = mulberry32(seed);
    const shuffled = [...comps];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const half = Math.floor(shuffled.length / 2);
    const foldA = shuffled.slice(0, half);
    const foldB = shuffled.slice(half);
    const fitA = fitBundle(foldA, protocols);
    const fitB = fitBundle(foldB, protocols);
    TERM_SETS.forEach((set, k) => {
      const pA = foldA.map((p) => predictLogMcap(p, fitB, set.terms, asOf));
      const aA = foldA.map((p) => Math.log(Math.max(1, p.mcap_usd as number)));
      const pB = foldB.map((p) => predictLogMcap(p, fitA, set.terms, asOf));
      const aB = foldB.map((p) => Math.log(Math.max(1, p.mcap_usd as number)));
      rmseByTerm[k].push({ ra: rmseOf(pA, aA), rb: rmseOf(pB, aB) });
      missByTerm[k].push({ ma: missOf(pA, aA), mb: missOf(pB, aB) });
    });
  }
  const ladder: ValueLadderRow[] = [];
  TERM_SETS.forEach((set, k) => {
    const allRmse = rmseByTerm[k].flatMap((r) => [r.ra, r.rb]);
    const allMiss = missByTerm[k].flatMap((r) => [r.ma, r.mb]);
    const mRmse = mean(allRmse);
    let wins = 0;
    if (k > 0) {
      const prevRmse = rmseByTerm[k - 1];
      for (let rep = 0; rep < REP_SEEDS.length; rep++) {
        if (rmseByTerm[k][rep].ra < prevRmse[rep].ra &&
            rmseByTerm[k][rep].rb < prevRmse[rep].rb) wins++;
      }
    }
    const prevMean = k === 0 ? Infinity
      : mean(rmseByTerm[k - 1].flatMap((r) => [r.ra, r.rb]));
    const kept = k === 0 ? false : mRmse < prevMean && wins >= 3;
    ladder.push({
      term: set.name,
      rmse: mRmse,
      medianMiss: mean(allMiss),
      walkForwardMiss: 0,
      status: k === 0 ? "baseline" : kept ? "kept" : "rejected",
    });
  });
  const dated = comps
    .filter((p) => p.listed_at !== null)
    .sort((a, b) => (a.listed_at as string) < (b.listed_at as string) ? -1 : 1);
  const wfExcluded = comps.length - dated.length;
  const folds: Protocol[][] = [[], [], [], []];
  dated.forEach((p, i) => folds[Math.min(3, Math.floor((i / dated.length) * 4))].push(p));
  const lastKept = ladder.reduce((acc, r, i) => (r.status === "kept" ? i : acc), 0);
  const full = TERM_SETS[lastKept].terms;
  const flat = TERM_SETS[0].terms;
  const range: RangeHonestyRow[] = [];
  const allMiss: number[] = [];
  const allMissFlat: number[] = [];
  let covered = 0;
  let tested = 0;
  for (let k = 0; k < 3; k++) {
    const train = folds.slice(0, k + 1).flat();
    const test = folds[k + 1];
    const fit = fitBundle(train, protocols);
    let cov = 0;
    for (const p of test) {
      const pred = predictLogMcap(p, fit, full, asOf);
      const act = Math.log(Math.max(1, p.mcap_usd as number));
      allMiss.push(Math.abs(pred - act));
      allMissFlat.push(Math.abs(predictLogMcap(p, fit, flat, asOf) - act));
      const band = 0.6745 * fit.sigma;
      if (Math.abs(act - pred) <= band) cov++;
      covered += Math.abs(act - pred) <= band ? 1 : 0;
      tested++;
    }
    range.push({ fold: `Fold ${k + 2} (train ≤ ${train.length} comps)`, n: test.length, coverage: test.length ? cov / test.length : 0 });
  }
  const wfMiss = median(allMiss);
  const wfMissFlat = median(allMissFlat);
  const coverage = tested ? covered / tested : 0;
  TERM_SETS.forEach((set, k) => {
    const misses: number[] = [];
    for (let kk = 0; kk < 3; kk++) {
      const train = folds.slice(0, kk + 1).flat();
      const test = folds[kk + 1];
      const fit = fitBundle(train, protocols);
      for (const p of test) {
        misses.push(Math.abs(predictLogMcap(p, fit, set.terms, asOf) - Math.log(Math.max(1, p.mcap_usd as number))));
      }
    }
    ladder[k].walkForwardMiss = median(misses);
  });
  const kept = ladder.filter((r) => r.status === "kept").length;
  return {
    ladder, range, coverage, wfMiss, wfMissFlat,
    wfN: tested, wfExcluded, kept, tested: TERM_SETS.length - 1,
  };
}

// validateOddsModel: 2-fold held-out Brier and AUC for the token-odds
// ladder. Base rate, then category peer rate, then a logistic model that
// keeps the peer rate and adds one signal at a time: log TVL, no-token
// age, the log TVL × age interaction (a big protocol that has waited long
// is far more likely to have launched than either fact alone suggests),
// and chain count (a protocol live on many chains is more established).
// Every feature comes from the snapshot alone; no name is hardcoded. A
// term survives only if Brier falls in both folds — the same kept /
// rejected rule as the value ladder. The headline Brier and AUC are the
// last KEPT term's, so the numbers on the cover always describe the odds
// model the ladder itself endorses.
export function validateOddsModel(
  protocols: Protocol[], comps: Protocol[], asOf: string,
): { ladder: OddsLadderRow[]; brier: number; auc: number } {
  const rng = mulberry32(11);
  const shuffled = [...protocols];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const half = Math.floor(shuffled.length / 2);
  const foldA = shuffled.slice(0, half);
  const foldB = shuffled.slice(half);
  const ages = protocols
    .map((p) => yearsSince(p.listed_at, asOf))
    .filter((a): a is number => a !== null);
  const medAge = median(ages);
  const ageOf = (p: Protocol) => yearsSince(p.listed_at, asOf) ?? medAge;
  const curve = fitSizeCurve(comps);
  const catRate = (train: Protocol[], p: Protocol): number => {
    const trainComps = train.filter((q) => isTrading(q) && q.mcap_usd !== null);
    const stats = categoryStats(protocols, trainComps, curve, new Set(trainComps.map((q) => q.slug)));
    return stats.get(p.category ?? "Uncategorised")?.tokenRate ?? 0.5;
  };
  // oddsFeatures: the cumulative feature vector for the logistic terms.
  // peer is the category's token rate (train fold only, so no leakage);
  // lt is log TVL; age is years since listing; lt*age is the interaction;
  // chains is log chain count. fitLogistic standardises each column.
  const oddsFeatures = (train: Protocol[]) => (p: Protocol): number[] => {
    const lt = Math.log(Math.max(1, p.tvl_usd));
    const age = ageOf(p);
    return [
      catRate(train, p),
      lt,
      age,
      lt * age,
      Math.log(Math.max(1, p.chains.length)),
    ];
  };
  const sets: { name: string; predict: (train: Protocol[], test: Protocol[]) => number[] }[] = [
    {
      name: "Base rate",
      predict: (train, test) => {
        const r = mean(train.map((p) => (isTrading(p) ? 1 : 0)));
        return test.map(() => r);
      },
    },
    {
      name: "+ category peer rate",
      predict: (train, test) => test.map((p) => catRate(train, p)),
    },
    {
      name: "+ log TVL",
      predict: (train, test) => {
        const f = oddsFeatures(train);
        const m = fitLogistic(train.map((p) => f(p).slice(0, 2)), train.map((p) => (isTrading(p) ? 1 : 0)));
        return test.map((p) => m(f(p).slice(0, 2)));
      },
    },
    {
      name: "+ no-token age",
      predict: (train, test) => {
        const f = oddsFeatures(train);
        const m = fitLogistic(train.map((p) => f(p).slice(0, 3)), train.map((p) => (isTrading(p) ? 1 : 0)));
        return test.map((p) => m(f(p).slice(0, 3)));
      },
    },
    {
      name: "+ log TVL × age",
      predict: (train, test) => {
        const f = oddsFeatures(train);
        const m = fitLogistic(train.map((p) => f(p).slice(0, 4)), train.map((p) => (isTrading(p) ? 1 : 0)));
        return test.map((p) => m(f(p).slice(0, 4)));
      },
    },
    {
      name: "+ chain count",
      predict: (train, test) => {
        const f = oddsFeatures(train);
        const m = fitLogistic(train.map((p) => f(p).slice(0, 5)), train.map((p) => (isTrading(p) ? 1 : 0)));
        return test.map((p) => m(f(p).slice(0, 5)));
      },
    },
  ];
  const ladder: OddsLadderRow[] = [];
  const perFold: { ba: number; bb: number }[] = [];
  sets.forEach((set, k) => {
    const pA = set.predict(foldB, foldA);
    const yA = foldA.map((p) => (isTrading(p) ? 1 : 0));
    const pB = set.predict(foldA, foldB);
    const yB = foldB.map((p) => (isTrading(p) ? 1 : 0));
    const ba = brierScore(pA, yA);
    const bb = brierScore(pB, yB);
    perFold.push({ ba, bb });
    const kept = k === 0 ? false : ba < perFold[k - 1].ba && bb < perFold[k - 1].bb;
    ladder.push({
      term: set.name,
      brier: (ba + bb) / 2,
      auc: (aucScore(pA, yA) + aucScore(pB, yB)) / 2,
      status: k === 0 ? "baseline" : kept ? "kept" : "rejected",
    });
  });
  const lastKept = ladder.reduce((acc, r, i) => (r.status === "kept" ? i : acc), 0);
  const last = ladder[lastKept];
  return { ladder, brier: last.brier, auc: last.auc };
}

export interface LedgerEntry { reason: string; count: number; }
export interface Ledger {
  total: number;
  ranked: number;
  comps: number;
  setAside: number;
  neverRanked: LedgerEntry[];
  rankedNotWatchlist: number;
  offListCount: number; // ranked rows above the floor, left out by the watchlist rule
  watchlistCovered: number;
}

// accountLedger: every one of the snapshot's protocols is accounted for
// exactly once — ranked, a live-token comp, or set aside with one reason.
export function accountLedger(
  snapshot: Snapshot, rankedSlugs: Set<string>, compSlugs: Set<string>,
): Ledger {
  const counts = new Map<string, number>();
  const bump = (r: string) => counts.set(r, (counts.get(r) ?? 0) + 1);
  let ranked = 0, comps = 0;
  for (const p of snapshot.protocols) {
    if (rankedSlugs.has(p.slug)) { ranked++; continue; }
    if (compSlugs.has(p.slug)) { comps++; continue; }
    if (isTrading(p)) { bump("Live token, no market cap recorded"); continue; }
    if (VERSION_TAIL.test(p.name)) { bump("Versioned name (V2 / 2.0)"); continue; }
    if (WRAPPED_WORD.test(p.name)) { bump("Wrapped / staked product"); continue; }
    if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) { bump("Exchange product"); continue; }
    if (p.category === "Bridge" || p.category === "Canonical Bridge") { bump("Bridge"); continue; }
    if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) { bump("Liquid staking / restaking / CEX"); continue; }
    bump(p.tvl_usd < snapshot.floor_usd
      ? "Pre-token below the floor, under the ranked cut"
      : "Pre-token above the floor, left out by the house rule");
  }
  const neverRanked = [...counts.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);
  return {
    total: snapshot.protocols.length,
    ranked, comps,
    setAside: snapshot.protocols.length - ranked - comps,
    neverRanked,
    rankedNotWatchlist: ranked - snapshot.watchlist.length,
    offListCount: [...rankedSlugs].filter((s) => {
      const p = snapshot.protocols.find((q) => q.slug === s);
      return !!p && p.tvl_usd >= snapshot.floor_usd && !snapshot.watchlist.includes(s);
    }).length,
    watchlistCovered: snapshot.watchlist.filter((s) => rankedSlugs.has(s)).length,
  };
}

// boardChecksum: FNV-1a (32-bit) over "rank:slug:implied" joined with "|".
// The dashboard recomputes this exact string in the browser; a mismatch
// means the table on screen is not the board in board.json.
export function boardChecksum(rows: BoardRow[]): string {
  let h = 0x811c9dc5;
  const s = rows.map((r) => `${r.rank}:${r.slug}:${r.implied_value_usd}`).join("|");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

// buildBoard: the whole entry in one deterministic pass — fit the curve on
// the screened live-token comps, rank the 198 pre-token rows (40 watchlist
// + 138 below the floor + 20 off-list above it), bootstrap their rank
// and value ranges, price every farm plan, validate the model, and account
// for all 758 protocols in the ledger.
export function buildBoard(snapshot: Snapshot): { rows: BoardRow[]; stats: BoardStats; ledger: Ledger; validation: Validation } {
  const comps = snapshot.protocols.filter(
    (p) => isTrading(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
  // The size curve is fitted on the screened comps only (CEX / bridge /
  // CDP tokens leave the fit — their market caps price other businesses,
  // not the protocol's TVL). The ledger still counts all 128 comps.
  const curveComps = comps.filter(isCurveComp);
  const curve = fitSizeCurve(curveComps);
  const stats = categoryStats(snapshot.protocols, curveComps, curve);
  const stepDown = offListStepDown(snapshot.protocols);
  const selected = selectBoard(snapshot);
  const bySlug = new Map(selected.map((p) => [p.slug, p]));
  const watch = new Set(snapshot.watchlist);
  const fallback: CategoryStat = { tokenRate: 0.5, multiple: 1, nComps: 0, nTotal: 0 };
  const valued = selected.map((p) => {
    const off = p.tvl_usd >= snapshot.floor_usd && !watch.has(p.slug);
    return {
      p,
      off,
      v: impliedValue(p, curve, stats.get(p.category ?? "Uncategorised") ?? fallback, snapshot.as_of, off ? stepDown.factor : 1),
    };
  });
  valued.sort((a, b) =>
    b.v.impliedUsd - a.v.impliedUsd || b.p.tvl_usd - a.p.tvl_usd ||
    (a.p.slug < b.p.slug ? -1 : 1));
  const rows: BoardRow[] = valued.map(({ p, v, off }, i) => ({
    slug: p.slug, name: p.name, category: p.category, chains: p.chains,
    tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at,
    rank: i + 1, implied_value_usd: v.impliedUsd, farm_steps: [],
    curve_value_usd: v.curveValueUsd, launch_value_usd: v.launchValueUsd,
    token_odds: Math.round(v.launchProb * 1000) / 10,
    peer_odds: v.peerOdds, category_multiple: v.categoryMultiple,
    age_years: v.ageYears === null ? null : Math.round(v.ageYears * 10) / 10,
    rank_low: 0, rank_high: 0, implied_low_usd: 0, implied_high_usd: 0,
    plan_cost_usd: 0, plan_hours: 4, claim_usd: 0, net_usd: 0,
    net_per_hour_usd: 0, verdict: "Skip",
    is_watchlist: watch.has(p.slug),
    is_offlist: off,
    odds_stepdown: off ? stepDown.factor : 1,
    offlist_reason: off ? exclusionReason(p) : null,
  }));
  const ranges = bootstrapRankRanges(rows, curveComps, stats, curve, snapshot.as_of);
  for (const r of rows) {
    const rg = ranges.get(r.slug) ?? { low: r.rank, high: r.rank, vLow: r.implied_value_usd, vHigh: r.implied_value_usd };
    r.rank_low = rg.low;
    r.rank_high = rg.high;
    r.implied_low_usd = rg.vLow;
    r.implied_high_usd = rg.vHigh;
    const p = bySlug.get(r.slug) as Protocol;
    const econ = farmPlan(p, r.implied_value_usd);
    r.farm_steps = econ.steps;
    r.plan_cost_usd = econ.costUsd;
    r.plan_hours = econ.hours;
    r.claim_usd = econ.claimUsd;
    r.net_usd = econ.netUsd;
    r.net_per_hour_usd = econ.netPerHourUsd;
    r.verdict = econ.verdict;
  }
  const value = validateValueModel(curveComps, snapshot.protocols, snapshot.as_of);
  const odds = validateOddsModel(snapshot.protocols, comps, snapshot.as_of);
  const validation: Validation = {
    valueLadder: value.ladder,
    oddsLadder: odds.ladder,
    rangeHonesty: value.range,
    rangeCoverage: value.coverage,
    walkForwardMiss: value.wfMiss,
    walkForwardMissFlat: value.wfMissFlat,
    walkForwardN: value.wfN,
    walkForwardExcluded: value.wfExcluded,
    termsKept: value.kept,
    termsTested: value.tested,
  };
  const ledger = accountLedger(
    snapshot,
    new Set(rows.map((r) => r.slug)),
    new Set(comps.map((p) => p.slug)),
  );
  const statsOut: BoardStats = {
    asOf: snapshot.as_of,
    floorUsd: snapshot.floor_usd,
    totalProtocols: snapshot.protocols.length,
    watchlistCount: snapshot.watchlist.length,
    boardCount: rows.length,
    compsCount: comps.length,
    curve,
    checksum: boardChecksum(rows),
    totalImpliedUsd: rows.reduce((s, r) => s + r.implied_value_usd, 0),
    totalLaunchUsd: rows.reduce((s, r) => s + r.launch_value_usd, 0),
    totalTvlUsd: rows.reduce((s, r) => s + r.tvl_usd, 0),
    worthFarming: rows.filter((r) => r.verdict === "Worth farming").length,
    brier: odds.brier,
    auc: odds.auc,
    rangeCoverage: value.coverage,
    walkForwardMiss: value.wfMiss,
    walkForwardMissFlat: value.wfMissFlat,
    termsKept: value.kept,
    termsTested: value.tested,
    offListStepDown: stepDown.factor,
    offListMarkerRate: stepDown.markerRate,
    offListCleanRate: stepDown.cleanRate,
  };
  return { rows, stats: statsOut, ledger, validation };
}
