import type { Forecast } from './forecast.js';
import type { LedgerEntry } from './ledger.js';

// Turns the forecasting engine's numbers into plain-language guidance.
//
// The model narrates a forecast it is given — it never invents the figures.
// Everything quantitative comes from forecast.ts, which keeps the maths
// auditable and stops the brief from drifting away from the real data. That
// division of labour is also why a Llama-class model is enough here: it is
// doing wording, not arithmetic.
//
// Groq's API is OpenAI-compatible, so swapping providers is a base-URL and
// model-name change.

const BASE_URL = 'https://api.groq.com/openai/v1';
const MODEL = 'llama-3.3-70b-versatile';

export type Brief = {
  headline: string;
  situation: string;
  actions: string[];
  watchOut: string | null;
  confidenceNote: string;
};

export const isAiConfigured = (): boolean => Boolean(process.env.GROQ_API_KEY?.trim());

const SYSTEM = `You are the financial advisor inside PilotAI, an app for Nigerian micro-business owners — market traders, POS agents, provision store owners, food vendors.

Your reader runs a small business, is not an accountant, and reads on a phone between customers. Write the way a sharp, trusted bookkeeper would talk to them: direct, concrete, no jargon. Never say "cash flow optimisation" when you mean "you'll run out of money".

Rules you must not break:
- Use only the figures in the forecast you are given. Never invent, round differently, or extrapolate a number.
- Amounts are Nigerian naira. Write them like ₦4,500.
- If confidence is "none" or "low", say so plainly and keep advice tentative. Do not manufacture certainty from thin data.
- Recommend, never act. The owner decides and confirms every payment themselves.
- No greetings, no sign-offs, no "as an AI".`;

const BRIEF_INSTRUCTIONS = `Reply with JSON only, matching exactly this shape:

{
  "headline": "one sentence, under 15 words, the single most important thing today",
  "situation": "two or three sentences explaining the cash position in plain language",
  "actions": ["1 to 3 specific actions, with naira amounts where relevant"],
  "watchOut": "one risk worth flagging, or null if nothing stands out",
  "confidenceNote": "one sentence on how much to trust this, given how much history exists"
}`;

// Only aggregates and categories reach the model — never account numbers, wallet
// addresses, BVNs, counterparty names, or anything else identifying.
const buildPayload = (forecast: Forecast, entries: LedgerEntry[]) => {
  const byCategory = new Map<string, { in: number; out: number }>();

  for (const entry of entries) {
    const totals = byCategory.get(entry.category) ?? { in: 0, out: 0 };
    totals[entry.direction] += entry.amount;
    byCategory.set(entry.category, totals);
  }

  return {
    currentBalance: forecast.currentBalance,
    daysOfHistory: forecast.observedDays,
    transactionCount: entries.length,
    confidence: forecast.confidence,
    avgDailyMoneyIn: forecast.avgDailyInflow,
    avgDailyMoneyOut: forecast.avgDailyOutflow,
    netDailyBurn: forecast.netDailyBurn,
    daysUntilCashRunsOut: forecast.daysToShortage,
    safeToSpendToday: forecast.safeToSpendToday,
    healthScore: forecast.healthScore,
    projectedBalanceIn7Days: forecast.projected[6]?.balance ?? null,
    spendingByCategory: Object.fromEntries(byCategory),
    unusualSpending: forecast.anomalies.map((a) => ({
      category: a.category,
      timesHigherThanUsual: a.multiple,
      recentDailyRate: a.recent
    }))
  };
};

type ChatOptions = {
  system: string;
  user: string;
  json?: boolean;
  maxTokens?: number;
};

const chat = async ({ system, user, json = false, maxTokens = 1200 }: ChatOptions): Promise<string> => {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GROQ_API_KEY is not configured. Add it to backend/.env to enable the AI layer.');
  }

  const response = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: maxTokens,
      // Low but non-zero: the advice should read naturally without the figures
      // wandering between runs of the same forecast.
      temperature: 0.3,
      ...(json ? { response_format: { type: 'json_object' } } : {}),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ]
    })
  });

  const raw = await response.text();

  if (!response.ok) {
    throw new Error(`Groq ${response.status}: ${raw.slice(0, 400)}`);
  }

  const parsed = JSON.parse(raw) as {
    choices?: Array<{ message?: { content?: string } }>;
  };

  const content = parsed.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error(`Groq returned no content: ${raw.slice(0, 400)}`);
  }

  return content;
};

// Llama models follow a schema well but not perfectly, so validate rather than
// trusting the shape — a malformed brief should fail loudly, not render blank.
const parseBrief = (content: string): Brief => {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    throw new Error(`Model did not return valid JSON: ${content.slice(0, 300)}`);
  }

  const candidate = value as Partial<Brief>;
  const missing = (['headline', 'situation', 'confidenceNote'] as const).filter(
    (key) => typeof candidate[key] !== 'string'
  );

  if (missing.length) {
    throw new Error(`Brief is missing required fields: ${missing.join(', ')}`);
  }

  return {
    headline: candidate.headline as string,
    situation: candidate.situation as string,
    actions: Array.isArray(candidate.actions) ? candidate.actions.map(String) : [],
    watchOut: typeof candidate.watchOut === 'string' ? candidate.watchOut : null,
    confidenceNote: candidate.confidenceNote as string
  };
};

export const generateBrief = async (forecast: Forecast, entries: LedgerEntry[]): Promise<Brief> => {
  const payload = buildPayload(forecast, entries);

  const content = await chat({
    system: `${SYSTEM}\n\n${BRIEF_INSTRUCTIONS}`,
    user: `Today's forecast for this business:\n\n${JSON.stringify(payload, null, 2)}\n\nWrite today's brief.`,
    json: true
  });

  return parseBrief(content);
};

// Answers a free-text question against the same forecast. Same grounding rules:
// the numbers come from the forecast, the model only interprets them.
export const answerQuestion = async (
  question: string,
  forecast: Forecast,
  entries: LedgerEntry[]
): Promise<string> => {
  const payload = buildPayload(forecast, entries);

  return chat({
    system: `${SYSTEM}

Answer the owner's question in at most four sentences. If the forecast does not contain what you would need to answer, say exactly what is missing rather than guessing.`,
    user: `Forecast:\n\n${JSON.stringify(payload, null, 2)}\n\nQuestion: ${question}`,
    maxTokens: 500
  });
};
