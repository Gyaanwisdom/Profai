import type { Category, LedgerEntry } from './ledger.js';

// Cash-flow forecasting via exponential smoothing over daily net flow.
//
// Deliberately not a black box: every number carries the inputs it came from so
// the UI can show its working, and confidence degrades honestly when there is
// too little history rather than projecting false precision.

export type DailyFlow = {
  date: string;
  inflow: number;
  outflow: number;
  net: number;
};

export type Anomaly = {
  category: Category;
  recent: number;
  baseline: number;
  multiple: number;
  detail: string;
};

export type Forecast = {
  currentBalance: number;
  observedDays: number;
  confidence: 'none' | 'low' | 'medium' | 'high';
  avgDailyInflow: number;
  avgDailyOutflow: number;
  netDailyBurn: number;
  daysToShortage: number | null;
  safeToSpendToday: number;
  projected: Array<{ date: string; balance: number }>;
  anomalies: Anomaly[];
  healthScore: number;
  basis: string[];
};

const DAY_MS = 86_400_000;
const SMOOTHING = 0.4; // higher = more weight on recent days
const RESERVE_DAYS = 3; // cash held back before calling anything "safe to spend"

const dayKey = (iso: string): string => new Date(iso).toISOString().slice(0, 10);

export const toDailyFlows = (entries: LedgerEntry[]): DailyFlow[] => {
  const byDay = new Map<string, DailyFlow>();

  for (const entry of entries) {
    const key = dayKey(entry.date);
    const flow = byDay.get(key) ?? { date: key, inflow: 0, outflow: 0, net: 0 };

    if (entry.direction === 'in') {
      flow.inflow += entry.amount;
    } else {
      flow.outflow += entry.amount;
    }

    flow.net = flow.inflow - flow.outflow;
    byDay.set(key, flow);
  }

  // Fill gaps: a day with no activity is a real zero, and dropping it would
  // overstate the average daily burn.
  const days = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
  if (days.length < 2) {
    return days;
  }

  const filled: DailyFlow[] = [];
  const start = new Date(days[0].date).getTime();
  const end = new Date(days[days.length - 1].date).getTime();

  for (let t = start; t <= end; t += DAY_MS) {
    const key = new Date(t).toISOString().slice(0, 10);
    filled.push(byDay.get(key) ?? { date: key, inflow: 0, outflow: 0, net: 0 });
  }

  return filled;
};

// Exponentially weighted mean, most recent observation weighted highest.
const smooth = (values: number[]): number => {
  if (!values.length) {
    return 0;
  }

  return values.reduce((acc, value, index) => (index === 0 ? value : SMOOTHING * value + (1 - SMOOTHING) * acc));
};

const confidenceFor = (days: number): Forecast['confidence'] => {
  if (days === 0) return 'none';
  if (days < 4) return 'low';
  if (days < 10) return 'medium';
  return 'high';
};

export const detectAnomalies = (flows: DailyFlow[], entries: LedgerEntry[]): Anomaly[] => {
  if (flows.length < 4) {
    return [];
  }

  // Compare the most recent quarter of the window against everything before it.
  const cutoffIndex = Math.floor(flows.length * 0.75);
  const cutoff = flows[cutoffIndex].date;

  const spendByCategory = (predicate: (entry: LedgerEntry) => boolean) => {
    const totals = new Map<Category, number>();
    for (const entry of entries) {
      if (entry.direction !== 'out' || !predicate(entry)) continue;
      totals.set(entry.category, (totals.get(entry.category) ?? 0) + entry.amount);
    }
    return totals;
  };

  const recentDays = flows.length - cutoffIndex;
  const baselineDays = cutoffIndex;
  if (recentDays < 1 || baselineDays < 1) {
    return [];
  }

  const recent = spendByCategory((entry) => dayKey(entry.date) >= cutoff);
  const baseline = spendByCategory((entry) => dayKey(entry.date) < cutoff);

  const anomalies: Anomaly[] = [];

  for (const [category, total] of recent) {
    const recentRate = total / recentDays;
    const baselineRate = (baseline.get(category) ?? 0) / baselineDays;

    // Ignore trivial amounts so a ₦50 blip cannot look like a 10x spike.
    if (recentRate < 100 || baselineRate <= 0) {
      continue;
    }

    const multiple = recentRate / baselineRate;
    if (multiple >= 1.5) {
      anomalies.push({
        category,
        recent: Math.round(recentRate),
        baseline: Math.round(baselineRate),
        multiple: Number(multiple.toFixed(1)),
        detail: `${category} spending is running ${multiple.toFixed(1)}x its earlier daily rate (₦${Math.round(recentRate).toLocaleString()}/day vs ₦${Math.round(baselineRate).toLocaleString()}/day).`
      });
    }
  }

  return anomalies.sort((a, b) => b.multiple - a.multiple);
};

export const buildForecast = (entries: LedgerEntry[], currentBalance: number, horizonDays = 14): Forecast => {
  const flows = toDailyFlows(entries);
  const observedDays = flows.length;
  const confidence = confidenceFor(observedDays);

  const avgDailyInflow = smooth(flows.map((flow) => flow.inflow));
  const avgDailyOutflow = smooth(flows.map((flow) => flow.outflow));
  const netDailyBurn = avgDailyOutflow - avgDailyInflow;

  const projected: Array<{ date: string; balance: number }> = [];
  let running = currentBalance;
  for (let day = 1; day <= horizonDays; day += 1) {
    running -= netDailyBurn;
    projected.push({
      date: new Date(Date.now() + day * DAY_MS).toISOString().slice(0, 10),
      balance: Math.round(running)
    });
  }

  // Only meaningful when actually losing money; otherwise there is no shortage.
  const daysToShortage = netDailyBurn > 0 ? Math.max(0, Math.floor(currentBalance / netDailyBurn)) : null;

  const reserve = Math.max(0, netDailyBurn) * RESERVE_DAYS;
  const safeToSpendToday = Math.max(0, Math.round(currentBalance - reserve));

  const anomalies = detectAnomalies(flows, entries);

  const basis = [
    `${observedDays} day${observedDays === 1 ? '' : 's'} of activity across ${entries.length} transaction${entries.length === 1 ? '' : 's'}.`,
    `Average daily money in ₦${Math.round(avgDailyInflow).toLocaleString()}, money out ₦${Math.round(avgDailyOutflow).toLocaleString()}.`,
    netDailyBurn > 0
      ? `Net burn is ₦${Math.round(netDailyBurn).toLocaleString()}/day, so the balance is trending down.`
      : `Money in exceeds money out by ₦${Math.round(-netDailyBurn).toLocaleString()}/day, so there is no projected shortage.`,
    `Safe-to-spend holds back ${RESERVE_DAYS} days of burn as reserve.`
  ];

  if (confidence === 'none') {
    basis.push('No transaction history yet — add entries or sync wallet activity before trusting any projection.');
  } else if (confidence === 'low') {
    basis.push('Fewer than 4 days of history, so this is directional only.');
  }

  return {
    currentBalance,
    observedDays,
    confidence,
    avgDailyInflow: Math.round(avgDailyInflow),
    avgDailyOutflow: Math.round(avgDailyOutflow),
    netDailyBurn: Math.round(netDailyBurn),
    daysToShortage,
    safeToSpendToday,
    projected,
    anomalies,
    healthScore: scoreHealth({ netDailyBurn, daysToShortage, anomalies, confidence }),
    basis
  };
};

// 0-100 composite. Runway dominates, anomalies and thin data pull it down.
const scoreHealth = (input: {
  netDailyBurn: number;
  daysToShortage: number | null;
  anomalies: Anomaly[];
  confidence: Forecast['confidence'];
}): number => {
  if (input.confidence === 'none') {
    return 0;
  }

  let score = 50;

  if (input.daysToShortage === null) {
    score += 35; // cash-positive
  } else if (input.daysToShortage >= 30) {
    score += 30;
  } else if (input.daysToShortage >= 14) {
    score += 18;
  } else if (input.daysToShortage >= 7) {
    score += 5;
  } else {
    score -= 20;
  }

  score -= Math.min(20, input.anomalies.length * 8);

  if (input.confidence === 'low') score -= 10;
  if (input.confidence === 'medium') score -= 4;

  return Math.max(0, Math.min(100, Math.round(score)));
};
