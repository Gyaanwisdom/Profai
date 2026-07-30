// Client for the PilotAI backend. Every call hits the live BMONI sandbox or the
// forecasting/AI layer — there are no sample-data fallbacks here on purpose. If
// a call fails the UI must show that it failed, not quietly render fiction.

export type Status = {
  status: string;
  bmoniConfigured: boolean;
  signerConfigured: boolean;
  aiConfigured: boolean;
  account: { firstName: string; smartWalletAddress: string; isDemo: boolean } | null;
};

export type Balance = {
  currency: string;
  amount: number;
  available: number;
  source: 'live';
};

export type Category = 'sale' | 'supplier' | 'transport' | 'personal' | 'rent' | 'other';

export type LedgerEntry = {
  id: string;
  date: string;
  description: string;
  amount: number;
  direction: 'in' | 'out';
  category: Category;
  origin: 'manual' | 'bmoni';
};

export type Anomaly = {
  category: Category;
  recent: number;
  baseline: number;
  multiple: number;
  detail: string;
};

export type ProjectedDay = {
  date: string;
  balance: number;
  low: number;
  high: number;
};

export type WeekdayFactor = {
  weekday: string;
  offset: number;
  observations: number;
};

export type Backtest = {
  runnable: boolean;
  samples: number;
  meanAbsError: number;
  medianAbsError: number;
  withinBand: number;
  detail: string;
};

export type HealthComponent = {
  name: string;
  score: number;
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

export type RiskSignal = {
  kind: 'duplicate' | 'velocity' | 'new-payee' | 'concentration';
  severity: 'high' | 'medium' | 'low';
  confidence: number;
  title: string;
  detail: string;
  suggestedAction: string;
  entryIds: string[];
};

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

export type Policy = {
  maxSingleExpense?: number;
  maxPersonalShare?: number;
  supplierOverdueDays?: number;
};

export type PolicyBreach = {
  rule: string;
  severity: 'high' | 'medium';
  detail: string;
  entryIds: string[];
};

export type SavingsGoal = {
  target: number;
  current: number;
  progress: number;
  onTrack: boolean;
  requiredDailySaving: number;
  projectedDaysToTarget: number | null;
  detail: string;
};

export type Forecast = {
  currentBalance: number;
  walletBalance: number;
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
  riskSignals: RiskSignal[];
  suppliers: SupplierInsight[];
  policyBreaches: PolicyBreach[];
  savings: SavingsGoal | null;
  basis: string[];
};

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

export type Brief = {
  headline: string;
  situation: string;
  actions: string[];
  watchOut: string | null;
  confidenceNote: string;
};

export type BriefResponse = {
  brief: Brief;
  forecast: Forecast;
  generatedInMs: number;
};

// Shape as returned by the BMONI sandbox — not { name, code }.
export type Bank = { bankName: string; bankCode: string };

export type VerifiedAccount = {
  accountNumber: string;
  accountHolderName: string;
  bankCode: string;
};

export type PayoutResult = {
  proposalId: string;
  status: string;
  recipient: VerifiedAccount;
  signed: Record<string, unknown>;
};

const apiBase = import.meta.env.VITE_API_BASE_URL?.replace(/\/+$|\s+$/g, '') ?? '';

// Surfaces the backend's error body, which carries the real BMONI status code
// and message — vital when diagnosing a sandbox failure in front of judges.
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly details?: unknown) {
    super(message);
    this.name = 'ApiError';
  }
}

/* ---------------------------------------------------------------- */
/* Account                                                           */
/*                                                                   */
/* One PilotAI account is one BMONI user with its own wallet. The    */
/* token is signed by the server; we only store and replay it, and   */
/* it cannot be edited into someone else's identity.                 */
/* ---------------------------------------------------------------- */

const ACCOUNT_KEY = 'pilotai.account.v1';

export type Account = {
  bmoniUserId: string;
  smartWalletId: string;
  smartWalletAddress: string;
  firstName: string;
};

export type StoredAccount = { account: Account; accountToken: string };

export const loadAccount = (): StoredAccount | null => {
  try {
    const raw = window.localStorage.getItem(ACCOUNT_KEY);
    return raw ? (JSON.parse(raw) as StoredAccount) : null;
  } catch {
    return null;
  }
};

const saveAccount = (stored: StoredAccount): StoredAccount => {
  try {
    window.localStorage.setItem(ACCOUNT_KEY, JSON.stringify(stored));
  } catch {
    // Private-mode browsers refuse writes; the session copy still works.
  }
  return stored;
};

export const signOut = () => {
  try {
    window.localStorage.removeItem(ACCOUNT_KEY);
  } catch {
    // Nothing to do — the caller reloads either way.
  }
};

const request = async <T>(path: string, options: RequestInit = {}): Promise<T> => {
  const stored = loadAccount();

  const res = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(stored ? { 'x-pilotai-account': stored.accountToken } : {}),
      ...(options.headers as Record<string, string> | undefined)
    }
  });

  const text = await res.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // Leave as text so the message is still readable.
  }

  if (!res.ok) {
    const asRecord = body as { error?: string; details?: unknown } | null;
    throw new ApiError(asRecord?.error ?? `Request failed (${res.status})`, res.status, asRecord?.details);
  }

  return body as T;
};

export const createAccount = async (input: {
  firstName: string;
  phoneNumber: string;
  email?: string;
}): Promise<StoredAccount> => {
  const result = await request<StoredAccount & { railStarted: boolean; fundingNote: string }>('/api/account', {
    method: 'POST',
    body: JSON.stringify(input)
  });

  return saveAccount({ account: result.account, accountToken: result.accountToken });
};

export const getStatus = () => request<Status>('/api/status');
export const getBalance = () => request<Balance>('/api/balance');

// The backend is stateless, so the owner's records — and their guardrail
// settings — travel with each request.
export const getForecast = (entries: LedgerEntry[], policy?: Policy, savingsTarget?: number) =>
  request<Forecast & { entries: LedgerEntry[] }>('/api/forecast', {
    method: 'POST',
    body: JSON.stringify({ entries, policy, savingsTarget })
  });

/* ---------------------------------------------------------------- */
/* Guardrail settings — stored beside the ledger, in the browser     */
/* ---------------------------------------------------------------- */

const SETTINGS_KEY = 'pilotai.settings.v1';

export type Settings = { policy: Policy; savingsTarget: number };

export const DEFAULT_SETTINGS: Settings = {
  policy: { maxSingleExpense: 5000, maxPersonalShare: 0.2, supplierOverdueDays: 3 },
  savingsTarget: 20000
};

export const loadSettings = (): Settings => {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Settings) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
};

export const saveSettings = (settings: Settings): Settings => {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Private-mode browsers refuse writes; keep the in-session copy.
  }
  return settings;
};

export const getBrief = (entries: LedgerEntry[]) =>
  request<BriefResponse>('/api/brief', { method: 'POST', body: JSON.stringify({ entries }) });

export const simulate = (
  decision: { amount: number; direction: 'in' | 'out' },
  entries: LedgerEntry[]
) =>
  request<{ scenario: Scenario; forecast: Forecast }>('/api/simulate', {
    method: 'POST',
    body: JSON.stringify({ ...decision, entries })
  });

export const ask = (question: string, entries: LedgerEntry[]) =>
  request<{ answer: string }>('/api/ask', {
    method: 'POST',
    body: JSON.stringify({ question, entries })
  });

/* ---------------------------------------------------------------- */
/* Local ledger                                                      */
/*                                                                   */
/* Records live in the browser so the API can stay stateless. That is */
/* a demo-scale choice: the PRD calls for Postgres/Supabase, and this */
/* deliberately trades durability and multi-device sync for the       */
/* ability to run the whole product as one serverless deployment.     */
/* ---------------------------------------------------------------- */

const LEDGER_KEY = 'pilotai.ledger.v1';

export const loadLedger = (): LedgerEntry[] => {
  try {
    const raw = window.localStorage.getItem(LEDGER_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as LedgerEntry[]) : [];
  } catch {
    // Corrupt or unavailable storage must not take the whole app down.
    return [];
  }
};

const saveLedger = (entries: LedgerEntry[]): LedgerEntry[] => {
  try {
    window.localStorage.setItem(LEDGER_KEY, JSON.stringify(entries));
  } catch {
    // Private-mode browsers can refuse writes; keep the in-session copy.
  }
  return entries;
};

export const addEntry = (input: {
  description: string;
  amount: number;
  direction: 'in' | 'out';
  date?: string;
}): LedgerEntry[] => {
  const entry: LedgerEntry = {
    id: crypto.randomUUID(),
    date: input.date ?? new Date().toISOString(),
    description: input.description,
    amount: Math.abs(input.amount),
    direction: input.direction,
    category: 'other', // the backend re-derives this from the description
    origin: 'manual'
  };

  return saveLedger([...loadLedger(), entry]);
};

export const deleteEntry = (id: string): LedgerEntry[] =>
  saveLedger(loadLedger().filter((entry) => entry.id !== id));

export const clearLedger = (): LedgerEntry[] => saveLedger([]);

// Three weeks of a provision store's trading, sized against the ₦10,000 sandbox
// wallet. Sample data, labelled as such — but every figure computed from it is
// real, and the shape is drawn from how a market trader actually trades.
//
// Three weeks rather than one is deliberate: weekday seasonality needs two full
// weeks before it will model a pattern, and the walk-forward backtest needs
// history to validate against. A shorter sample leaves both silent, which
// hides the two things that most distinguish this from bookkeeping.
const DAY = 86_400_000;

const buildSample = (): Array<{
  description: string;
  amount: number;
  direction: 'in' | 'out';
  daysAgo: number;
}> => {
  const rows: Array<{ description: string; amount: number; direction: 'in' | 'out'; daysAgo: number }> = [];

  for (let daysAgo = 21; daysAgo >= 1; daysAgo -= 1) {
    const weekday = new Date(Date.now() - daysAgo * DAY).getUTCDay();

    // Saturday is market day; Sunday the shop is shut. This is the rhythm the
    // forecaster should discover on its own — it is never told about it.
    const takings =
      weekday === 6 ? 3200 : weekday === 0 ? 0 : weekday === 5 ? 1800 : 1150;

    if (takings > 0) {
      rows.push({ description: 'POS sales', amount: takings, direction: 'in', daysAgo });
    }

    // Restocks from the same supplier roughly every third day — enough of a
    // cadence for supplier intelligence to predict the next one.
    if (daysAgo % 3 === 0) {
      rows.push({ description: 'Mama Ngozi supplies', amount: 900, direction: 'out', daysAgo });
    }

    if (weekday !== 0) {
      rows.push({ description: 'Transport to market', amount: 120, direction: 'out', daysAgo });
    }

    if (daysAgo === 14 || daysAgo === 7) {
      rows.push({ description: 'Shop rent', amount: 700, direction: 'out', daysAgo });
    }

    if (daysAgo === 10) {
      rows.push({ description: 'Personal withdrawal', amount: 1800, direction: 'out', daysAgo });
    }
  }

  // Recent transport creep — a true anomaly for the detector to find, of the
  // kind that quietly erodes a thin margin.
  rows.push({ description: 'Transport to market', amount: 640, direction: 'out', daysAgo: 2 });
  rows.push({ description: 'Transport to market', amount: 700, direction: 'out', daysAgo: 1 });

  // A payment sent twice within the hour — the double-send that drains a small
  // business, and the single most useful thing the risk checks catch.
  rows.push({ description: 'Okada delivery', amount: 250, direction: 'out', daysAgo: 1 });
  rows.push({ description: 'Okada delivery', amount: 250, direction: 'out', daysAgo: 1 });

  // Well outside this trader's normal payment size, and to a name never paid
  // before: the shape of both a fat-finger and a scam.
  rows.push({ description: 'Emeka new supplier', amount: 4200, direction: 'out', daysAgo: 1 });

  return rows;
};

export const seedSampleWeek = (): LedgerEntry[] => {
  const now = Date.now();

  return saveLedger(
    buildSample().map((row, index) => ({
      id: crypto.randomUUID(),
      // Spread within the day so the duplicate pair lands minutes apart and the
      // 48-hour duplicate window sees them as a genuine repeat.
      date: new Date(now - row.daysAgo * DAY + index * 60_000).toISOString(),
      description: row.description,
      amount: row.amount,
      direction: row.direction,
      category: 'other' as Category,
      origin: 'manual' as const
    }))
  );
};

/* ---------------------------------------------------------------- */
/* Voice                                                             */
/* ---------------------------------------------------------------- */

export type VoiceLanguage = { code: string; label: string; note: string };

export type VoiceResult = {
  transcript: string;
  language: string;
  entry: {
    description: string;
    amount: number;
    direction: 'in' | 'out';
    confidence: number;
    needsReview: boolean;
  } | null;
  reason?: string;
  tookMs?: number;
};

export const getVoiceLanguages = () =>
  request<{ languages: VoiceLanguage[]; available: boolean }>('/api/voice/languages');

export const sendVoice = (audioBase64: string, mimeType: string, language: string) =>
  request<VoiceResult>('/api/voice', {
    method: 'POST',
    body: JSON.stringify({ audio: audioBase64, mimeType, language })
  });

export const getBanks = () => request<Bank[]>('/api/banks');

export const verifyAccount = (payload: { accountNumber: string; bankCode: string }) =>
  request<VerifiedAccount>('/api/payout/verify', { method: 'POST', body: JSON.stringify(payload) });

// `confirmed` is required by the backend. AI advice is never enough on its own —
// a payout only happens because the owner explicitly pressed confirm.
export const sendPayout = (payload: {
  accountNumber: string;
  bankCode: string;
  bankName: string;
  amount: string;
}) =>
  request<PayoutResult>('/api/payout', {
    method: 'POST',
    body: JSON.stringify({ ...payload, confirmed: true })
  });

export const getPayoutStatus = (proposalId: string) =>
  request<Record<string, unknown>>(`/api/payout/${proposalId}`);

export const naira = (value: number) => `₦${Math.round(value).toLocaleString('en-NG')}`;
