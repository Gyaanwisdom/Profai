import type { Forecast } from './forecast.js';
import type { LedgerEntry } from './ledger.js';

// Signals derived from the transaction record itself.
//
// Everything here is computed from data the app actually holds: amounts, dates,
// descriptions, direction, category. Nothing is invented. Features that would
// need data we do not capture — per-product sales, customer receivables, peer
// cohorts — are deliberately absent rather than faked, because a fabricated
// benchmark presented as real is worse than a missing feature.

/* ------------------------------------------------------------------ */
/* Fraud and error patterns                                            */
/* ------------------------------------------------------------------ */

export type RiskSignal = {
  kind: 'duplicate' | 'velocity' | 'new-payee' | 'concentration';
  severity: 'high' | 'medium' | 'low';
  confidence: number; // 0-1, how strongly the data supports this
  title: string;
  detail: string;
  suggestedAction: string;
  entryIds: string[];
};

const DAY_MS = 86_400_000;
const norm = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');

// Same payee, same amount, close together — the classic double-submit, and the
// shape a duplicated payment takes whether it is a slip or a scam.
const findDuplicates = (entries: LedgerEntry[]): RiskSignal[] => {
  const outgoing = entries.filter((e) => e.direction === 'out');
  const seen = new Map<string, LedgerEntry[]>();

  for (const entry of outgoing) {
    const key = `${norm(entry.description)}|${entry.amount}`;
    seen.set(key, [...(seen.get(key) ?? []), entry]);
  }

  const signals: RiskSignal[] = [];

  for (const group of seen.values()) {
    if (group.length < 2) continue;

    const sorted = [...group].sort((a, b) => +new Date(a.date) - +new Date(b.date));
    for (let i = 1; i < sorted.length; i += 1) {
      const gapHours = (+new Date(sorted[i].date) - +new Date(sorted[i - 1].date)) / 3_600_000;
      if (gapHours > 48) continue;

      // Tighter gaps are far likelier to be an accident than a real repeat.
      const confidence = gapHours <= 2 ? 0.9 : gapHours <= 12 ? 0.7 : 0.5;

      signals.push({
        kind: 'duplicate',
        severity: confidence >= 0.7 ? 'high' : 'medium',
        confidence,
        title: 'Possible duplicate payment',
        detail: `₦${sorted[i].amount.toLocaleString()} to "${sorted[i].description}" was recorded twice within ${
          gapHours < 1 ? 'an hour' : `${Math.round(gapHours)} hours`
        }.`,
        suggestedAction: 'Check whether this went out twice before paying anything else to them.',
        entryIds: [sorted[i - 1].id, sorted[i].id]
      });
    }
  }

  return signals;
};

const median = (values: number[]): number => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

// A payment far outside its own normal size. Catches the fat-finger extra zero
// as readily as a drained account.
//
// Compared against the payee's own history where there is enough of it, not the
// global median. A trader who pays ₦120 transport daily and ₦900 to a supplier
// weekly has a global median of ₦120 — which makes every ordinary supplier
// payment look like an anomaly. A rule that cries wolf on routine spending is
// worse than no rule, because it trains the owner to ignore the real one.
const findVelocitySpikes = (entries: LedgerEntry[]): RiskSignal[] => {
  const outgoing = entries.filter((e) => e.direction === 'out');
  if (outgoing.length < 5) return [];

  const globalMedian = median(outgoing.map((e) => e.amount));
  if (globalMedian <= 0) return [];

  const byPayee = new Map<string, number[]>();
  for (const entry of outgoing) {
    const key = norm(entry.description);
    byPayee.set(key, [...(byPayee.get(key) ?? []), entry.amount]);
  }

  const signals: RiskSignal[] = [];
  const flaggedPayees = new Set<string>();

  for (const entry of outgoing) {
    const key = norm(entry.description);
    const peers = byPayee.get(key) ?? [];

    // One signal per payee — the same finding repeated is noise, not evidence.
    if (flaggedPayees.has(key)) continue;

    // Enough history with this payee to know what normal looks like for them.
    const hasOwnHistory = peers.length >= 3;
    const baseline = hasOwnHistory ? median(peers) : globalMedian;
    if (baseline <= 0) continue;

    const multiple = entry.amount / baseline;
    if (multiple < 5 || entry.amount <= 500) continue;

    flaggedPayees.add(key);
    signals.push({
      kind: 'velocity',
      severity: multiple >= 10 ? 'high' : 'medium',
      confidence: Number(Math.min(0.95, 0.4 + multiple / 25).toFixed(2)),
      title: 'Unusually large payment',
      detail: hasOwnHistory
        ? `₦${entry.amount.toLocaleString()} to "${entry.description}" is ${multiple.toFixed(
            1
          )}x what you normally pay them (₦${baseline.toLocaleString()}).`
        : `₦${entry.amount.toLocaleString()} to "${entry.description}" is ${multiple.toFixed(
            1
          )}x your typical payment of ₦${baseline.toLocaleString()}.`,
      suggestedAction:
        multiple >= 10
          ? 'Confirm the amount before it goes out — an extra zero looks exactly like this.'
          : 'Worth a second look if this was not planned.',
      entryIds: [entry.id]
    });
  }

  return signals;
};

// Money leaving to somewhere it has never gone before is the single most
// common shape of a scam payment.
const findNewPayees = (entries: LedgerEntry[]): RiskSignal[] => {
  const outgoing = [...entries]
    .filter((e) => e.direction === 'out')
    .sort((a, b) => +new Date(a.date) - +new Date(b.date));

  if (outgoing.length < 4) return [];

  const cutoff = Date.now() - 3 * DAY_MS;
  const known = new Set<string>();
  const signals: RiskSignal[] = [];

  for (const entry of outgoing) {
    const key = norm(entry.description);
    const isNew = !known.has(key);
    known.add(key);

    // Only flag a first-time payee when it is both recent and material.
    if (isNew && +new Date(entry.date) >= cutoff && entry.amount >= 500) {
      signals.push({
        kind: 'new-payee',
        severity: 'low',
        confidence: 0.6,
        title: 'First payment to this name',
        detail: `₦${entry.amount.toLocaleString()} to "${entry.description}" — nothing has gone to that name before.`,
        suggestedAction: 'Fine if you know them. If it came from a message or a call, verify before sending more.',
        entryIds: [entry.id]
      });
    }
  }

  return signals;
};

export const detectRiskSignals = (entries: LedgerEntry[]): RiskSignal[] =>
  [...findDuplicates(entries), ...findVelocitySpikes(entries), ...findNewPayees(entries)]
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 6);

/* ------------------------------------------------------------------ */
/* Supplier intelligence                                               */
/* ------------------------------------------------------------------ */

export type SupplierInsight = {
  name: string;
  payments: number;
  totalPaid: number;
  averagePayment: number;
  averageGapDays: number | null;
  nextDueInDays: number | null;
  shareOfSpend: number;
  affordable: boolean;
  detail: string;
};

// Learns each supplier's payment rhythm and checks the next one against the
// forecast, so "can I cover the next order" is answered before it is asked.
export const supplierIntelligence = (entries: LedgerEntry[], forecast: Forecast): SupplierInsight[] => {
  const supplierPayments = entries.filter((e) => e.direction === 'out' && e.category === 'supplier');
  if (supplierPayments.length < 2) return [];

  const totalOut = entries.filter((e) => e.direction === 'out').reduce((s, e) => s + e.amount, 0) || 1;

  const byName = new Map<string, LedgerEntry[]>();
  for (const entry of supplierPayments) {
    const key = norm(entry.description);
    byName.set(key, [...(byName.get(key) ?? []), entry]);
  }

  const insights: SupplierInsight[] = [];

  for (const group of byName.values()) {
    // A single payment is not a relationship — there is no cadence to learn and
    // nothing useful to say about when the next one is due.
    if (group.length < 2) continue;

    const sorted = [...group].sort((a, b) => +new Date(a.date) - +new Date(b.date));
    const totalPaid = sorted.reduce((s, e) => s + e.amount, 0);
    const averagePayment = totalPaid / sorted.length;

    let averageGapDays: number | null = null;
    let nextDueInDays: number | null = null;

    if (sorted.length >= 2) {
      const gaps: number[] = [];
      for (let i = 1; i < sorted.length; i += 1) {
        gaps.push((+new Date(sorted[i].date) - +new Date(sorted[i - 1].date)) / DAY_MS);
      }
      averageGapDays = Math.round(gaps.reduce((s, g) => s + g, 0) / gaps.length);

      const sinceLast = (Date.now() - +new Date(sorted[sorted.length - 1].date)) / DAY_MS;
      nextDueInDays = Math.round(averageGapDays - sinceLast);
    }

    const affordable = averagePayment <= forecast.safeToSpendToday;

    insights.push({
      name: sorted[sorted.length - 1].description,
      payments: sorted.length,
      totalPaid: Math.round(totalPaid),
      averagePayment: Math.round(averagePayment),
      averageGapDays,
      nextDueInDays,
      shareOfSpend: Number((totalPaid / totalOut).toFixed(2)),
      affordable,
      detail:
        nextDueInDays === null
          ? `${sorted.length} payments averaging ₦${Math.round(averagePayment).toLocaleString()}.`
          : nextDueInDays <= 0
            ? `Usually paid every ${averageGapDays} days — the next one is due now, and ₦${Math.round(
                averagePayment
              ).toLocaleString()} ${affordable ? 'is within' : 'is above'} today's safe-to-spend.`
            : `Usually paid every ${averageGapDays} days — next due in about ${nextDueInDays} day${
                nextDueInDays === 1 ? '' : 's'
              }, typically ₦${Math.round(averagePayment).toLocaleString()}.`
    });
  }

  return insights.sort((a, b) => b.totalPaid - a.totalPaid).slice(0, 4);
};

/* ------------------------------------------------------------------ */
/* Expense policy engine                                               */
/* ------------------------------------------------------------------ */

export type Policy = {
  maxSingleExpense?: number;
  maxPersonalShare?: number; // share of total money in, 0-1
  supplierOverdueDays?: number;
};

export type PolicyBreach = {
  rule: string;
  severity: 'high' | 'medium';
  detail: string;
  entryIds: string[];
};

// Owner-set guardrails, evaluated against the real record. These recommend and
// warn; they never block, and nothing here moves money on its own.
export const evaluatePolicies = (
  entries: LedgerEntry[],
  policy: Policy,
  suppliers: SupplierInsight[]
): PolicyBreach[] => {
  const breaches: PolicyBreach[] = [];

  if (policy.maxSingleExpense && policy.maxSingleExpense > 0) {
    const over = entries.filter((e) => e.direction === 'out' && e.amount > policy.maxSingleExpense!);
    if (over.length) {
      breaches.push({
        rule: `Expenses over ₦${policy.maxSingleExpense.toLocaleString()} need review`,
        severity: 'medium',
        detail: `${over.length} payment${over.length === 1 ? '' : 's'} above your limit, largest ₦${Math.max(
          ...over.map((e) => e.amount)
        ).toLocaleString()}.`,
        entryIds: over.map((e) => e.id)
      });
    }
  }

  if (policy.maxPersonalShare && policy.maxPersonalShare > 0) {
    const totalIn = entries.filter((e) => e.direction === 'in').reduce((s, e) => s + e.amount, 0);
    const personal = entries.filter((e) => e.direction === 'out' && e.category === 'personal');
    const personalTotal = personal.reduce((s, e) => s + e.amount, 0);
    const share = totalIn > 0 ? personalTotal / totalIn : 0;

    if (share > policy.maxPersonalShare) {
      breaches.push({
        rule: `Personal withdrawals capped at ${Math.round(policy.maxPersonalShare * 100)}% of takings`,
        severity: 'high',
        detail: `Personal withdrawals are ${Math.round(share * 100)}% of money in (₦${Math.round(
          personalTotal
        ).toLocaleString()} of ₦${Math.round(totalIn).toLocaleString()}).`,
        entryIds: personal.map((e) => e.id)
      });
    }
  }

  if (policy.supplierOverdueDays && policy.supplierOverdueDays > 0) {
    const overdue = suppliers.filter(
      (s) => s.nextDueInDays !== null && s.nextDueInDays <= -policy.supplierOverdueDays!
    );
    for (const supplier of overdue) {
      breaches.push({
        rule: `Supplier payments more than ${policy.supplierOverdueDays} days late`,
        severity: 'medium',
        detail: `${supplier.name} is about ${Math.abs(supplier.nextDueInDays!)} days past its usual payment date.`,
        entryIds: []
      });
    }
  }

  return breaches;
};

/* ------------------------------------------------------------------ */
/* Savings goal                                                        */
/* ------------------------------------------------------------------ */

export type SavingsGoal = {
  target: number;
  current: number;
  progress: number;
  onTrack: boolean;
  requiredDailySaving: number;
  projectedDaysToTarget: number | null;
  detail: string;
};

// Progress measured against the same forecast that drives everything else, so
// the target date is a projection rather than a wish.
export const savingsGoal = (forecast: Forecast, target: number, byDays = 30): SavingsGoal | null => {
  if (!target || target <= 0) return null;

  const current = Math.max(0, forecast.currentBalance);
  const progress = Math.min(1, current / target);
  const shortfall = Math.max(0, target - current);
  const requiredDailySaving = shortfall / byDays;

  // Positive netDailyBurn means money is leaving, so surplus is its negation.
  const dailySurplus = -forecast.netDailyBurn;
  const projectedDaysToTarget =
    shortfall === 0 ? 0 : dailySurplus > 0 ? Math.ceil(shortfall / dailySurplus) : null;

  const onTrack = projectedDaysToTarget !== null && projectedDaysToTarget <= byDays;

  return {
    target,
    current: Math.round(current),
    progress: Number(progress.toFixed(2)),
    onTrack,
    requiredDailySaving: Math.round(requiredDailySaving),
    projectedDaysToTarget,
    detail:
      shortfall === 0
        ? `Target reached — you are holding ₦${Math.round(current).toLocaleString()}.`
        : projectedDaysToTarget === null
          ? `At the current rate you are not gaining ground. Freeing up ₦${Math.round(
              requiredDailySaving
            ).toLocaleString()} a day would get you there in ${byDays} days.`
          : onTrack
            ? `On track — about ${projectedDaysToTarget} days at your current surplus.`
            : `About ${projectedDaysToTarget} days at the current rate. To hit ${byDays} days you would need ₦${Math.round(
                requiredDailySaving
              ).toLocaleString()} a day.`
  };
};
