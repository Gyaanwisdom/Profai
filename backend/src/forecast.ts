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

// A projected day carries its uncertainty. A single line would imply precision
// the data does not support — the band is what makes this a forecast rather
// than an extrapolated average.
export type ProjectedDay = {
  date: string;
  balance: number;
  low: number;
  high: number;
};

// Additive, not multiplicative. A ratio against the mean explodes when the mean
// sits near zero — which is precisely the case for a break-even trader — and can
// even go negative, which is meaningless as a multiplier. An offset in naira is
// numerically stable and reads better: "Saturdays bring ₦1,800 more than usual".
export type WeekdayFactor = {
  weekday: string;
  offset: number;
  observations: number;
};

// Walk-forward validation: predict a day using only the days before it, then
// compare against what actually happened. This is the honest way to claim the
// forecast works — and it reports its own error rather than asserting accuracy.
export type Backtest = {
  runnable: boolean;
  samples: number;
  meanAbsError: number;
  medianAbsError: number;
  withinBand: number; // share of days the actual fell inside the predicted band
  detail: string;
};

// A single 0-100 number is unarguable and therefore useless — the owner cannot
// act on it. Breaking it into scored components turns the score into a to-do
// list, and shows which lever actually moves it.
export type HealthComponent = {
  name: string;
  score: number; // 0-100 for this component
  weight: number;
  detail: string;
};

export type Outlook = {
  period: 'week' | 'month';
  days: number;
  projectedBalance: number;
  low: number;
  high: number;
  netChange: number;
  detail: string;
};

export type Forecast = {
  currentBalance: number;
  observedDays: number;
  confidence: 'none' | 'low' | 'medium' | 'high';
  avgDailyInflow: number;
  avgDailyOutflow: number;
  netDailyBurn: number;
  volatility: number;
  daysToShortage: number | null;
  worstCaseDaysToShortage: number | null;
  safeToSpendToday: number;
  projected: ProjectedDay[];
  weekdayProfile: WeekdayFactor[];
  backtest: Backtest;
  anomalies: Anomaly[];
  healthScore: number;
  healthComponents: HealthComponent[];
  outlook: Outlook[];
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

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Small traders have intensely uneven weeks — market days, Sunday closures. A
// flat average smears that out and predicts a Saturday like a Tuesday.
//
// Requires two full weeks before it will apply: with one observation per
// weekday the "pattern" is just that day's noise, and a confidently wrong
// weekly shape is worse than no shape at all.
export const weekdayProfile = (flows: DailyFlow[]): WeekdayFactor[] => {
  if (flows.length < 14) {
    return [];
  }

  const overallMean = flows.reduce((sum, f) => sum + f.net, 0) / flows.length;

  const buckets = new Map<number, number[]>();
  for (const flow of flows) {
    const day = new Date(flow.date).getUTCDay();
    buckets.set(day, [...(buckets.get(day) ?? []), flow.net]);
  }

  const factors: WeekdayFactor[] = [];
  for (const [day, values] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
    if (values.length < 2) continue;
    const mean = values.reduce((s, v) => s + v, 0) / values.length;
    factors.push({
      weekday: WEEKDAYS[day],
      // Damped toward zero so one unusual week cannot dominate the weekly shape.
      offset: Math.round(0.6 * (mean - overallMean)),
      observations: values.length
    });
  }

  return factors.length >= 5 ? factors : [];
};

// Standard deviation of daily net flow — how unpredictable this business is.
// Drives the width of the projection band.
const stdDev = (values: number[]): number => {
  if (values.length < 2) return 0;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
};

const offsetFor = (profile: WeekdayFactor[], date: Date): number => {
  if (!profile.length) return 0;
  return profile.find((f) => f.weekday === WEEKDAYS[date.getUTCDay()])?.offset ?? 0;
};

const project = (
  currentBalance: number,
  dailyNet: number,
  volatility: number,
  profile: WeekdayFactor[],
  horizonDays: number,
  from = Date.now()
): ProjectedDay[] => {
  const days: ProjectedDay[] = [];
  let running = currentBalance;

  for (let day = 1; day <= horizonDays; day += 1) {
    const date = new Date(from + day * DAY_MS);
    running += dailyNet + offsetFor(profile, date);

    // Uncertainty compounds with the square root of time — the standard random
    // walk result. Day 9 is not nine times as uncertain as day 1.
    const spread = volatility * Math.sqrt(day);

    days.push({
      date: date.toISOString().slice(0, 10),
      balance: Math.round(running),
      low: Math.round(running - spread),
      high: Math.round(running + spread)
    });
  }

  return days;
};

// Predicts each day from only the days before it, then measures the miss.
const runBacktest = (flows: DailyFlow[]): Backtest => {
  const MIN_TRAIN = 4;
  if (flows.length < MIN_TRAIN + 2) {
    return {
      runnable: false,
      samples: 0,
      meanAbsError: 0,
      medianAbsError: 0,
      withinBand: 0,
      detail: `Needs ${MIN_TRAIN + 2} days of history to validate itself; there are ${flows.length}.`
    };
  }

  const errors: number[] = [];
  let inBand = 0;

  for (let cut = MIN_TRAIN; cut < flows.length; cut += 1) {
    const train = flows.slice(0, cut);
    const actual = flows[cut];

    // Validate the model that actually ships. Testing the flat mean while the
    // projection applies weekday offsets measures the wrong thing — and
    // understates accuracy badly on a business with a real weekly rhythm.
    const profile = weekdayProfile(train);
    const predicted = smooth(train.map((f) => f.net)) + offsetFor(profile, new Date(actual.date));
    const spread = stdDev(train.map((f) => f.net));

    errors.push(Math.abs(actual.net - predicted));
    if (actual.net >= predicted - spread && actual.net <= predicted + spread) {
      inBand += 1;
    }
  }

  const sorted = [...errors].sort((a, b) => a - b);
  const meanAbsError = errors.reduce((s, e) => s + e, 0) / errors.length;
  const medianAbsError = sorted[Math.floor(sorted.length / 2)];
  const withinBand = inBand / errors.length;

  return {
    runnable: true,
    samples: errors.length,
    meanAbsError: Math.round(meanAbsError),
    medianAbsError: Math.round(medianAbsError),
    withinBand: Number(withinBand.toFixed(2)),
    detail: `Tested on ${errors.length} past day${errors.length === 1 ? '' : 's'}: typical miss ₦${Math.round(
      medianAbsError
    ).toLocaleString()}/day, and ${Math.round(withinBand * 100)}% of days landed inside the predicted range.`
  };
};

export const buildForecast = (entries: LedgerEntry[], currentBalance: number, horizonDays = 14): Forecast => {
  const flows = toDailyFlows(entries);
  const observedDays = flows.length;
  const confidence = confidenceFor(observedDays);

  const avgDailyInflow = smooth(flows.map((flow) => flow.inflow));
  const avgDailyOutflow = smooth(flows.map((flow) => flow.outflow));
  const netDailyBurn = avgDailyOutflow - avgDailyInflow;
  const volatility = stdDev(flows.map((flow) => flow.net));

  const profile = weekdayProfile(flows);
  const projected = project(currentBalance, -netDailyBurn, volatility, profile, horizonDays);
  const backtest = runBacktest(flows);

  // Only meaningful when actually losing money; otherwise there is no shortage.
  const daysToShortage = netDailyBurn > 0 ? Math.max(0, Math.floor(currentBalance / netDailyBurn)) : null;

  // The number that should drive a decision: how fast the money could go if the
  // next fortnight runs a standard deviation worse than the central estimate.
  const worstCaseBurn = netDailyBurn + volatility;
  const worstCaseDaysToShortage =
    worstCaseBurn > 0 ? Math.max(0, Math.floor(currentBalance / worstCaseBurn)) : null;

  const reserve = Math.max(0, netDailyBurn) * RESERVE_DAYS;
  const safeToSpendToday = Math.max(0, Math.round(currentBalance - reserve));

  const anomalies = detectAnomalies(flows, entries);

  const basis = [
    `${observedDays} day${observedDays === 1 ? '' : 's'} of activity across ${entries.length} transaction${entries.length === 1 ? '' : 's'}.`,
    `Average daily money in ₦${Math.round(avgDailyInflow).toLocaleString()}, money out ₦${Math.round(avgDailyOutflow).toLocaleString()}.`,
    netDailyBurn > 0
      ? `Net burn is ₦${Math.round(netDailyBurn).toLocaleString()}/day, so the balance is trending down.`
      : `Money in exceeds money out by ₦${Math.round(-netDailyBurn).toLocaleString()}/day, so there is no projected shortage.`,
    `Day-to-day swing is about ₦${Math.round(volatility).toLocaleString()}, which sets how wide the projected range is.`,
    `Safe-to-spend holds back ${RESERVE_DAYS} days of burn as reserve.`
  ];

  if (profile.length) {
    const busiest = [...profile].sort((a, b) => b.offset - a.offset)[0];
    const quietest = [...profile].sort((a, b) => a.offset - b.offset)[0];
    basis.push(
      `${busiest.weekday}s run about ₦${Math.abs(busiest.offset).toLocaleString()} better than a typical day and ${quietest.weekday}s about ₦${Math.abs(quietest.offset).toLocaleString()} worse, so the projection is shaped by weekday.`
    );
  } else if (observedDays >= 7) {
    basis.push('Not enough repeated weekdays yet to model a weekly pattern — the projection treats every day the same.');
  }

  if (backtest.runnable) {
    basis.push(backtest.detail);
  }

  if (confidence === 'none') {
    basis.push('No transaction history yet — add entries or sync wallet activity before trusting any projection.');
  } else if (confidence === 'low') {
    basis.push('Fewer than 4 days of history, so this is directional only.');
  }

  const healthComponents = scoreComponents({
    entries,
    flows,
    daysToShortage,
    anomalies,
    confidence,
    currentBalance
  });

  // Weighted mean of the components, so the headline number and the breakdown
  // can never disagree with each other.
  const totalWeight = healthComponents.reduce((s, c) => s + c.weight, 0) || 1;
  const healthScore =
    confidence === 'none'
      ? 0
      : Math.round(healthComponents.reduce((s, c) => s + c.score * c.weight, 0) / totalWeight);

  return {
    currentBalance,
    observedDays,
    confidence,
    avgDailyInflow: Math.round(avgDailyInflow),
    avgDailyOutflow: Math.round(avgDailyOutflow),
    netDailyBurn: Math.round(netDailyBurn),
    volatility: Math.round(volatility),
    daysToShortage,
    worstCaseDaysToShortage,
    safeToSpendToday,
    projected,
    weekdayProfile: profile,
    backtest,
    anomalies,
    healthScore,
    healthComponents,
    outlook: buildOutlook(currentBalance, projected),
    basis
  };
};

// Week and month views of the same projection, so the owner can look past
// tomorrow without doing the arithmetic. The 14-day horizon does not reach a
// full month, so the monthly figure extrapolates the daily rate and says so.
const buildOutlook = (currentBalance: number, projected: ProjectedDay[]): Outlook[] => {
  if (!projected.length) return [];

  const at = (days: number) => projected[Math.min(days, projected.length) - 1];
  const week = at(7);

  const perDay = (week.balance - currentBalance) / 7;
  const monthBalance = Math.round(currentBalance + perDay * 30);
  const monthSpread = (week.high - week.low) * Math.sqrt(30 / 7);

  const money = (v: number) => `₦${Math.round(v).toLocaleString()}`;

  return [
    {
      period: 'week',
      days: 7,
      projectedBalance: week.balance,
      low: week.low,
      high: week.high,
      netChange: Math.round(week.balance - currentBalance),
      detail: `In a week, about ${money(week.balance)} (range ${money(week.low)}–${money(week.high)}).`
    },
    {
      period: 'month',
      days: 30,
      projectedBalance: monthBalance,
      low: Math.round(monthBalance - monthSpread / 2),
      high: Math.round(monthBalance + monthSpread / 2),
      netChange: Math.round(monthBalance - currentBalance),
      detail: `In a month, about ${money(monthBalance)} if the current daily rate holds — a longer reach, so treat it as direction rather than a figure.`
    }
  ];
};

// Six components, each scored 0-100 and weighted. Anything the data cannot
// support (debt, for instance, which the ledger does not record) is left out
// rather than scored from nothing.
const scoreComponents = (input: {
  entries: LedgerEntry[];
  flows: DailyFlow[];
  daysToShortage: number | null;
  anomalies: Anomaly[];
  confidence: Forecast['confidence'];
  currentBalance: number;
}): HealthComponent[] => {
  const { entries, flows, daysToShortage, anomalies, confidence, currentBalance } = input;

  const totalIn = entries.filter((e) => e.direction === 'in').reduce((s, e) => s + e.amount, 0);
  const totalOut = entries.filter((e) => e.direction === 'out').reduce((s, e) => s + e.amount, 0);

  // 1. Runway — can this business survive a bad stretch?
  const runwayScore =
    daysToShortage === null ? 100 : daysToShortage >= 30 ? 90 : daysToShortage >= 14 ? 70 : daysToShortage >= 7 ? 45 : 15;

  // 2. Profitability — does money in exceed money out?
  const margin = totalIn > 0 ? (totalIn - totalOut) / totalIn : 0;
  const profitScore = Math.max(0, Math.min(100, Math.round(50 + margin * 200)));

  // 3. Spending discipline — how many leakage flags are live?
  const disciplineScore = Math.max(0, 100 - anomalies.length * 25);

  // 4. Revenue consistency — steady takings beat spiky ones of the same size.
  const inflows = flows.map((f) => f.inflow);
  const meanIn = inflows.reduce((s, v) => s + v, 0) / (inflows.length || 1);
  const spread = stdDev(inflows);
  const consistencyScore =
    meanIn <= 0 ? 0 : Math.max(0, Math.min(100, Math.round(100 - (spread / meanIn) * 60)));

  // 5. Reserve — how many days of outgoings does the balance cover?
  const dailyOut = totalOut / (flows.length || 1);
  const daysCovered = dailyOut > 0 ? currentBalance / dailyOut : 60;
  const reserveScore = Math.max(0, Math.min(100, Math.round((daysCovered / 30) * 100)));

  // 6. Data quality — a score built on three days should not look confident.
  const dataScore = confidence === 'high' ? 100 : confidence === 'medium' ? 70 : confidence === 'low' ? 35 : 0;

  const money = (v: number) => `₦${Math.round(v).toLocaleString()}`;

  return [
    {
      name: 'Runway',
      score: runwayScore,
      weight: 3,
      detail:
        daysToShortage === null
          ? 'Taking in more than you spend, so there is no projected shortage.'
          : `About ${daysToShortage} days of cash at the current burn.`
    },
    {
      name: 'Profitability',
      score: profitScore,
      weight: 3,
      detail: `${Math.round(margin * 100)}% of takings is left after costs (${money(totalIn)} in, ${money(totalOut)} out).`
    },
    {
      name: 'Spending discipline',
      score: disciplineScore,
      weight: 2,
      detail: anomalies.length
        ? `${anomalies.length} category running above its usual rate.`
        : 'No category is running above its usual rate.'
    },
    {
      name: 'Revenue consistency',
      score: consistencyScore,
      weight: 2,
      detail:
        meanIn <= 0
          ? 'No takings recorded yet.'
          : `Daily takings swing about ${money(spread)} around an average of ${money(meanIn)}.`
    },
    {
      name: 'Cash reserve',
      score: reserveScore,
      weight: 2,
      detail: `Balance covers about ${Math.round(daysCovered)} days of typical outgoings.`
    },
    {
      name: 'Data quality',
      score: dataScore,
      weight: 1,
      detail: `${flows.length} day${flows.length === 1 ? '' : 's'} of history — ${confidence} confidence.`
    }
  ];
};

/* ------------------------------------------------------------------ */
/* Decision support                                                    */
/*                                                                     */
/* The difference between "here is what will happen" and "here is what */
/* happens if you do this". Simulates a decision against the same      */
/* model before the owner commits to it.                              */
/* ------------------------------------------------------------------ */

export type Scenario = {
  verdict: 'safe' | 'tight' | 'risky';
  headline: string;
  balanceAfter: number;
  daysToShortageBefore: number | null;
  daysToShortageAfter: number | null;
  daysLost: number | null;
  worstCaseAfter: number;
  projected: ProjectedDay[];
};

export const simulate = (
  forecast: Forecast,
  entries: LedgerEntry[],
  decision: { amount: number; direction: 'in' | 'out' }
): Scenario => {
  const delta = decision.direction === 'out' ? -Math.abs(decision.amount) : Math.abs(decision.amount);
  const balanceAfter = forecast.currentBalance + delta;

  const flows = toDailyFlows(entries);
  const profile = weekdayProfile(flows);
  const projected = project(balanceAfter, -forecast.netDailyBurn, forecast.volatility, profile, 14);

  const daysAfter =
    forecast.netDailyBurn > 0 ? Math.max(0, Math.floor(balanceAfter / forecast.netDailyBurn)) : null;

  const daysLost =
    forecast.daysToShortage !== null && daysAfter !== null ? forecast.daysToShortage - daysAfter : null;

  // Worst case is what should decide it: the low edge of the band two weeks out.
  const worstCaseAfter = projected[projected.length - 1]?.low ?? balanceAfter;

  let verdict: Scenario['verdict'] = 'safe';
  if (balanceAfter < 0 || worstCaseAfter < 0) {
    verdict = 'risky';
  } else if (balanceAfter < forecast.safeToSpendToday * 0.25 || (daysAfter !== null && daysAfter < 7)) {
    verdict = 'tight';
  }

  const money = (value: number) => `₦${Math.round(value).toLocaleString()}`;

  const headline =
    verdict === 'risky'
      ? `Risky — this could put you ${money(Math.abs(Math.min(0, worstCaseAfter)))} short within two weeks.`
      : verdict === 'tight'
        ? `Tight — doable, but it leaves little room if takings dip.`
        : `Safe — you would still hold ${money(balanceAfter)} afterwards.`;

  return {
    verdict,
    headline,
    balanceAfter: Math.round(balanceAfter),
    daysToShortageBefore: forecast.daysToShortage,
    daysToShortageAfter: daysAfter,
    daysLost,
    worstCaseAfter,
    projected
  };
};

