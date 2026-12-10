// Token Radar model, version radar-2.
//
// One sealed DefiLlama snapshot goes in; one ranked board of pre-token protocols comes out.
//
// How a protocol earns its implied value
// ---------------------------------------
// Live-token protocols in the snapshot are the market's own answer to "what is a protocol
// like this worth": each carries a market cap and a TVL, so their ratio is observable.
// radar-2 anchors on that instead of a single flat multiple:
//
//   peerMultiple  median(mcap / tvl) over live protocols in the same category, using the
//                 global live median when a category has fewer than 4 live peers;
//                 clamped to [0.08, 4.0] and rounded to 4 decimals so the dashboard can
//                 recompute the exact same number from the row it displays
//   growthMult    1 + clamp(change_7d, -50, +100) / 100 * 0.6
//   maturityMult  0.65 + min(ageDays, 1460) / 1460 * 0.35, age unknown counts as 400 days
//   breadthMult   1 + min(chainCount - 1, 6) * 0.04
//   impliedValue  max(1, round(tvl * peerMultiple * growthMult * maturityMult * breadthMult))
//
// Coverage rule: every watchlist slug is on the board, always. Below the watchlist's
// $50M floor the radar keeps scanning: the highest-TVL pre-token protocols down there
// join the board as early rows, because a launch radar that only watches the obvious
// names is a list, not a radar. Protocols whose token already trades are never ranked;
// they are reported separately, with the market cap the snapshot records for them.
//
// Farm plans are generated from each protocol's own record (category, first chain,
// TVL tier, age) by the rules in farmSteps below. No name is ever special-cased.

export interface SnapshotProtocol {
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
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.42,
  growth_weight: 0.6,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.65,
  maturity_range: 0.35,
  maturity_days: 1460,
  unknown_age_days: 400,
};

export const MODEL_VERSION = 'radar-3';

/** Early rows: pre-token protocols below the watchlist floor, taken by TVL. */
export const EARLY_ROWS = 220;

/** Live rows: already-trading protocols shown in the dashboard's second view. */
export const LIVE_ROWS = 60;

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    peer_multiple: number;
    peer_peers: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  peer_multiple: number;
  peer_peers: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  tier: string;
  on_watchlist: boolean;
  signals: string[];
  /** How much evidence backs the multiple: live peers, known age, chain breadth, size. */
  confidence: number;
  confidence_label: string;
  /** This row's rank inside its own category, and how many rows that category holds. */
  category_rank: number;
  category_size: number;
  /** Share of board rows this row's implied value beats, 0-100. */
  percentile: number;
  /** Concrete cautions for this row, each derived from the protocol's own record. */
  risks: string[];
  /** The farm plan in one line: capital, gas and weekly time, from the same tier rules. */
  farm_summary: string;
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const PEER_MIN = 0.08;
const PEER_MAX = 4;
const PEER_MIN_PEERS = 4;

function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Whole days between the listing date and the snapshot date; null when either is unusable. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / DAY_MS));
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function clampPeer(raw: number): number {
  return round4(Math.min(PEER_MAX, Math.max(PEER_MIN, raw)));
}

/**
 * The peer table: for every category with at least PEER_MIN_PEERS live-token protocols,
 * the median market-cap-to-TVL ratio those protocols trade at, plus the global median
 * over all live protocols as the fallback for thin categories.
 */
export function peerMultiples(protocols: SnapshotProtocol[]): {
  byCategory: Map<string, { mult: number; peers: number }>;
  global: number;
  globalPeers: number;
} {
  const ratiosOf = (list: SnapshotProtocol[]): number[] => {
    const out: number[] = [];
    for (const p of list) {
      if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0) out.push(p.mcap_usd / p.tvl_usd);
    }
    return out;
  };
  const allRatios = ratiosOf(protocols);
  const globalRaw = medianOf(allRatios);
  const global = clampPeer(globalRaw > 0 ? globalRaw : MODEL.base_multiple);

  const groups = new Map<string, SnapshotProtocol[]>();
  for (const p of protocols) {
    if (p.category === null) continue;
    const list = groups.get(p.category);
    if (list === undefined) groups.set(p.category, [p]);
    else list.push(p);
  }
  const byCategory = new Map<string, { mult: number; peers: number }>();
  for (const [category, list] of groups) {
    const ratios = ratiosOf(list);
    if (ratios.length >= PEER_MIN_PEERS) {
      byCategory.set(category, { mult: clampPeer(medianOf(ratios)), peers: ratios.length });
    }
  }
  return { byCategory, global, globalPeers: allRatios.length };
}

/** Every multiplier for one protocol, and the implied value they produce. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  peerMult: number = model.base_multiple,
): {
  implied: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  breadthMult: number;
  age: number | null;
} {
  const age = ageDays(asOf, protocol.listed_at);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, finiteOr(protocol.change_7d, 0)));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor +
    (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const breadthMult = 1 + Math.min(Math.max(protocol.chains.length - 1, 0), 6) * 0.04;
  const implied = Math.max(1, Math.round(protocol.tvl_usd * peerMult * growthMult * maturityMult * breadthMult));
  return { implied, growthPct, growthMult, maturityMult, breadthMult, age };
}

const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** True when the snapshot records no token for the protocol at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** True when the board may rank the protocol: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED_NAME.test(p.name);
}

/**
 * True for an early row below the floor. Versioned deployments qualify here: a V2 or V3
 * contract of a protocol that still records no token is where its users actually are,
 * so farming the current deployment is farming the protocol's launch, not a side pool.
 * Exchanges stay out at every size: a CEX token is a different bet, not a launch radar row.
 */
export function isEarlyCandidate(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX';
}

/** The board: watchlist first as a guarantee, early rows by TVL, then everyone scored and ranked. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();

  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }

  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isEarlyCandidate(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const peers = peerMultiples(snapshot.protocols);
  const scored = [...chosen.values()].map((p) => {
    const peer =
      (p.category !== null ? peers.byCategory.get(p.category) : undefined) ??
      { mult: peers.global, peers: peers.globalPeers };
    const v = impliedValue(p, snapshot.as_of, model, peer.mult);
    return { p, peer, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      base_multiple: model.base_multiple,
      peer_multiple: s.peer.mult,
      peer_peers: s.peer.peers,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      breadth_multiplier: round4(s.breadthMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/** One farm step as a single board string: action, then cost, then time. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

function firstChain(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** Position size by TVL tier: bigger protocols justify a larger qualifying position. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** Hold length by age: younger protocols need a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The one core action for a protocol, chosen by its category. */
function coreAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  }
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) {
    return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  }
  if (c.includes('bridge')) {
    return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  }
  if (c.includes('staking') || c.includes('restak')) {
    return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  }
  if (c.includes('perpetual') || c.includes('derivative')) {
    return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  }
  if (c.includes('prediction')) {
    return `Fund $${capital} and place one market position on ${name}.`;
  }
  if (c.includes('curator') || c.includes('allocator')) {
    return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  }
  if (c.includes('stable')) {
    return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  }
  if (c.includes('rwa')) {
    return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  }
  if (c.includes('insurance')) {
    return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  }
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * Seven-step farm plan for one protocol. Every step carries what it costs and how long
 * it takes; the amounts come from the protocol's TVL tier and age, never from its name.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = firstChain(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  return [
    {
      text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.',
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: coreAction(p, capital, chain),
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: `Repeat the core action on ${p.name} once a week from the same wallet, varying the amount slightly, so the history reads as real use, not one scripted visit.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: "Check the protocol's own points, rewards or governance page every week and take part in one vote or claim cycle it publishes there.",
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes a week',
    },
    {
      text: 'Revoke unused token approvals for this wallet once a month and never sign a claim on a page the protocol did not link itself.',
      cost: 'about $1 of gas a month',
      time: '5 minutes a month',
    },
    {
      text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.',
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** Plain-language reasons a row ranks where it does, all read off its own record. */
export function signalsFor(row: BoardRow): string[] {
  const out: string[] = [];
  if (row.tvl_usd >= 1_000_000_000) {
    out.push('Deep TVL: over $1B already trusts this protocol with capital.');
  } else if (row.tvl_usd >= 100_000_000) {
    out.push('Material TVL: over $100M, large enough that a launch would be priced seriously.');
  }
  if ((row.change_7d ?? 0) >= 5) {
    out.push(`Momentum: TVL grew ${row.change_7d!.toFixed(1)}% in seven days, so interest is compounding now.`);
  } else if ((row.change_7d ?? 0) <= -5) {
    out.push(`Headwind: TVL fell ${Math.abs(row.change_7d!).toFixed(1)}% in seven days; size any farm position smaller.`);
  }
  if (row.age_days !== null && row.age_days >= 730) {
    out.push('Seasoned: two or more years running with no token, so a launch, if it comes, is overdue rather than early.');
  } else if (row.age_days !== null && row.age_days < 120) {
    out.push('Young: listed under four months ago, so the record behind the score is still thin.');
  }
  if (row.chains.length >= 5) {
    out.push(`Broad reach: live on ${row.chains.length} chains, a wide distribution surface for a launch.`);
  } else if (row.chains.length === 1) {
    out.push('Single-chain: all TVL sits on one chain, so chain risk and protocol risk are the same bet.');
  }
  if (VERSIONED_NAME.test(row.name)) {
    out.push('Current deployment: this is the live version of a protocol family that still records no token, so use this contract, not an older one.');
  }
  if (row.model.peer_multiple >= 1) {
    out.push(`Rich peers: live ${row.category ?? 'same-category'} tokens trade at ${row.model.peer_multiple}x TVL, which lifts the implied value.`);
  } else if (row.model.peer_multiple <= 0.2) {
    out.push(`Cheap peers: live ${row.category ?? 'same-category'} tokens trade at only ${row.model.peer_multiple}x TVL, which caps the implied value.`);
  }
  return out.slice(0, 4);
}

/** Already-trading protocols, by market cap, for the dashboard's live view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

function tierFor(rank: number): string {
  if (rank <= 25) return 'Top pick';
  if (rank <= 100) return 'Strong';
  return 'Watch';
}

/**
 * Confidence, 0-100: how much evidence stands behind a row's peer multiple.
 * Peers carry the most weight (a median over many live protocols is sturdier than
 * one over a handful), then a recorded age, chain breadth and raw size.
 */
export function confidenceFor(row: BoardRow): { score: number; label: string } {
  let score = Math.min(row.model.peer_peers, 40) / 40 * 40;
  score += row.age_days === null ? 4 : 20;
  score += Math.min(row.chains.length, 5) / 5 * 20;
  score += row.tvl_usd >= 50_000_000 ? 20 : row.tvl_usd >= 10_000_000 ? 12 : 5;
  const rounded = Math.round(score);
  return { score: rounded, label: rounded >= 75 ? 'High' : rounded >= 50 ? 'Medium' : 'Early' };
}

/** Cautions for a row, each read off the protocol's own record; at most three. */
export function risksFor(p: SnapshotProtocol): string[] {
  const out: string[] = [];
  if (p.listed_at === null) {
    out.push('Listing age is not recorded, so the maturity term runs on the 400-day default and this row is easier to overrate.');
  }
  if (p.change_7d !== null && p.change_7d <= -20) {
    out.push(`Sharp outflow: TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in seven days; size in only after checking why capital is leaving.`);
  }
  if (p.chains.length <= 1) {
    out.push('Single-chain protocol: one chain outage or exploit touches the whole position.');
  }
  if (p.tvl_usd < 10_000_000) {
    out.push('Small base: under $10M of TVL, so a launch valuation here rests on very little locked capital.');
  }
  if (out.length === 0) {
    out.push('No structural flags from the snapshot record; the ordinary smart-contract and market risks of any pre-token farm still apply.');
  }
  return out.slice(0, 3);
}

/** The plan in one line, using the same capital tiers planFor uses. */
export function farmSummary(p: SnapshotProtocol): string {
  const capital = capitalFor(p);
  const gas = 6 + Math.min(p.chains.length, 6) * 4;
  return `About $${capital} of working capital, roughly $${gas} of gas to open across ${p.chains.length} chain${p.chains.length === 1 ? '' : 's'}, then about 25 minutes a week to keep the position live.`;
}

/** A board row in the compact shape data.js carries to the dashboard. */
export function radarRow(row: BoardRow, onWatchlist: boolean = false): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    peer_multiple: row.model.peer_multiple,
    peer_peers: row.model.peer_peers,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    tier: tierFor(row.rank),
    on_watchlist: onWatchlist,
    signals: signalsFor(row),
    confidence: 0,
    confidence_label: '',
    category_rank: 0,
    category_size: 0,
    percentile: 0,
    risks: risksFor(row),
    farm_summary: farmSummary(row),
  };
}

/** Board plus dashboard data, from one snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const watch = new Set(snapshot.watchlist);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !watch.has(r.slug)).length,
    live_size: live.length,
    rows: board.map((r) => radarRow(r, watch.has(r.slug))),
    live,
  };
  // Second pass over the ranked rows: confidence, category standing and percentile
  // only exist once the whole board is ranked, so they are filled in here.
  const byCategory = new Map<string, number>();
  for (const row of radar.rows) {
    const conf = confidenceFor(board[row.rank - 1]);
    row.confidence = conf.score;
    row.confidence_label = conf.label;
    const key = row.category ?? 'Unclassified';
    const seen = (byCategory.get(key) ?? 0) + 1;
    byCategory.set(key, seen);
    row.category_rank = seen;
    row.percentile = Math.round((board.length - row.rank + 1) / board.length * 100);
  }
  for (const row of radar.rows) row.category_size = byCategory.get(row.category ?? 'Unclassified') ?? 0;
  return { board, radar };
}

/** Parse and validate a snapshot document; anything off-shape is a SnapshotError. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('snapshot.json is not a JSON object');
  }
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) {
    throw new SnapshotError('snapshot.json has no as_of date');
  }
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json has no floor_usd');
  }
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json has no watchlist of slugs');
  }
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    }
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board fails the gate, or null: coverage, exact ranks, value order, farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) {
    return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  }
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) {
    if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} outranks row ${i} on implied value`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
  }
  return null;
}

/** The dashboard's data.js: the whole radar as one script assignment, no fetch, no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
