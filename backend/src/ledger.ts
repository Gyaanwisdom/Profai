import { randomUUID } from 'crypto';
import * as bmoni from './bmoni.js';

// The unified transaction record the AI layer reasons over.
//
// This module is deliberately stateless: the owner's manual records live in the
// browser and arrive with each request. That keeps the API a pure function of
// its input, which is what lets it run as a serverless function — an in-memory
// store would be empty on most invocations because each request can land on a
// fresh instance.
//
// A sandbox wallet starts with no history, so BMONI activity alone cannot feed a
// forecast. Owner-entered sales and expenses are the primary signal; wallet
// activity is merged in and always wins on trust, since it is bank-confirmed.

export type Category =
  | 'sale'
  | 'supplier'
  | 'transport'
  | 'personal'
  | 'rent'
  | 'other';

export type LedgerEntry = {
  id: string;
  date: string;
  description: string;
  amount: number;
  direction: 'in' | 'out';
  category: Category;
  origin: 'manual' | 'bmoni';
};

// Ordered by specificity — the first match wins, so narrower patterns sit above
// broader ones. Written against how Nigerian traders actually label things:
// "supplies" and "supply" are as common as "supplier", and a trader writes
// "market" or "goods" far more often than "inventory".
const CATEGORY_HINTS: Array<[Category, RegExp]> = [
  ['supplier', /suppl(y|ies|ier)|stock|restock|wholesale|goods|inventory|market run|purchase/i],
  ['transport', /transport|fuel|petrol|diesel|bike|okada|keke|bus|delivery|logistics|fare/i],
  ['personal', /personal|withdraw|myself|family|school fees|upkeep|chop/i],
  ['rent', /rent|shop fee|levy|electricity|nepa|utility|light bill|water/i],
  ['sale', /sale|sold|customer|pos|payment received|takings|income/i]
];

export const categorise = (description: string): Category => {
  for (const [category, pattern] of CATEGORY_HINTS) {
    if (pattern.test(description)) {
      return category;
    }
  }
  return 'other';
};

// Normalises one client-supplied record. Anything the client sends is untrusted,
// so amounts are coerced and categories re-derived rather than taken on faith.
export const normaliseEntry = (input: {
  id?: string;
  description?: string;
  amount?: number | string;
  direction?: string;
  date?: string;
  category?: Category;
}): LedgerEntry => {
  const amount = Math.abs(Number(input.amount ?? 0));
  const description = String(input.description ?? '').trim();

  if (!description || !Number.isFinite(amount) || amount <= 0) {
    throw new Error('Each entry needs a description and a positive amount.');
  }

  return {
    id: input.id ?? randomUUID(),
    date: input.date ?? new Date().toISOString(),
    description,
    amount,
    direction: input.direction === 'out' ? 'out' : 'in',
    category: input.category ?? categorise(description),
    origin: 'manual'
  };
};

export const normaliseEntries = (input: unknown): LedgerEntry[] =>
  Array.isArray(input) ? input.map((entry) => normaliseEntry(entry ?? {})) : [];

const fromBmoni = (tx: bmoni.WalletTransaction): LedgerEntry => {
  const description = tx.description ?? 'Wallet activity';

  return {
    id: tx.id,
    date: tx.createdAt ?? new Date().toISOString(),
    description,
    amount: Math.abs(Number(tx.amount ?? 0)),
    direction: tx.direction === 'credit' ? 'in' : 'out',
    category: categorise(description),
    origin: 'bmoni'
  };
};

// Merged, oldest first — the order the forecasting model expects.
export const buildLedger = async (
  userId: string,
  smartWalletId: string,
  manualEntries: LedgerEntry[]
): Promise<LedgerEntry[]> => {
  const page = await bmoni.getTransactions(userId, smartWalletId);
  const merged = [...manualEntries, ...page.transactions.map(fromBmoni)];

  return merged.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
};

export const manualNet = (entries: LedgerEntry[]): number =>
  entries.reduce((sum, entry) => sum + (entry.direction === 'in' ? entry.amount : -entry.amount), 0);
