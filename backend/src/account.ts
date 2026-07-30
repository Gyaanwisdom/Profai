import { createHmac, timingSafeEqual } from 'crypto';
import type { Request } from 'express';

// Per-user identity, without a database.
//
// Every PilotAI account maps to its own BMONI user and smart wallet — BMONI is
// the identity and KYC rail, so there is no reason to invent a second one. The
// problem that leaves is trust: if the browser simply posted a bmoniUserId, any
// visitor could read anyone else's wallet by guessing an id.
//
// So the server issues an HMAC-signed token at account creation. The client
// stores and replays it; the server verifies the signature before honouring the
// identity inside. Forging one requires the signing secret, which never leaves
// the server. That keeps the API stateless — a requirement for running as a
// serverless function — while still authenticating the caller.

// BMONI validates against /^\+[1-9]\d{1,14}$/ — strict E.164. Nigerians write
// their number as 0814 746 8266, so demanding "+234…" would fail almost every
// real user on their first attempt. Normalise instead of rejecting.
export const normalisePhone = (input: string): string => {
  const trimmed = input.trim();
  const digits = trimmed.replace(/\D/g, '');

  // Already international and well-formed.
  if (trimmed.startsWith('+')) return `+${digits}`;

  // 08012345678 → +2348012345678 (the common local form)
  if (digits.length === 11 && digits.startsWith('0')) return `+234${digits.slice(1)}`;

  // 2348012345678 → +2348012345678 (pasted without the plus)
  if (digits.length === 13 && digits.startsWith('234')) return `+${digits}`;

  // 8012345678 → +2348012345678 (leading zero dropped)
  if (digits.length === 10 && !digits.startsWith('0')) return `+234${digits}`;

  // Anything else is passed through for BMONI to judge, so an unexpected but
  // valid international number is not mangled by a guess.
  return digits ? `+${digits}` : trimmed;
};

export type Identity = {
  bmoniUserId: string;
  smartWalletId: string;
  smartWalletAddress: string;
  firstName: string;
  issuedAt: number;
};

const secret = (): string => {
  const configured = process.env.ACCOUNT_TOKEN_SECRET?.trim();
  if (configured) return configured;

  // Fall back to a value that is already server-only, so the feature still
  // works on a deployment that has not set a dedicated secret.
  const derived = process.env.BMONI_API_KEY?.trim();
  if (derived) return `pilotai:${derived}`;

  throw new Error('ACCOUNT_TOKEN_SECRET (or BMONI_API_KEY) must be set to issue account tokens.');
};

const sign = (payload: string): string =>
  createHmac('sha256', secret()).update(payload).digest('base64url');

export const issueToken = (identity: Omit<Identity, 'issuedAt'>): string => {
  const payload = Buffer.from(JSON.stringify({ ...identity, issuedAt: Date.now() })).toString('base64url');
  return `${payload}.${sign(payload)}`;
};

export const verifyToken = (token: string | undefined): Identity | null => {
  if (!token || !token.includes('.')) return null;

  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;

  const expected = sign(payload);

  // Constant-time compare so a wrong token cannot be narrowed down by timing.
  try {
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  } catch {
    return null;
  }

  try {
    const identity = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Identity;
    return identity.bmoniUserId && identity.smartWalletId ? identity : null;
  } catch {
    return null;
  }
};

// The shared sandbox identity from the environment. Kept as a fallback so the
// deployed demo works for a first-time visitor who has not created an account,
// and so existing setup scripts keep functioning.
const demoIdentity = (): Identity | null => {
  const bmoniUserId = process.env.BMONI_DEMO_USER_ID?.trim();
  const smartWalletId = process.env.BMONI_DEMO_WALLET_ID?.trim();

  if (!bmoniUserId || !smartWalletId) return null;

  return {
    bmoniUserId,
    smartWalletId,
    smartWalletAddress: process.env.BMONI_DEMO_WALLET_ADDRESS?.trim() ?? '',
    firstName: 'Demo',
    issuedAt: 0
  };
};

export type ResolvedIdentity = Identity & { isDemo: boolean };

// Token first, shared demo identity second. A caller with a valid token is
// always acting as themselves, never as the shared account.
export const resolveIdentity = (req: Request): ResolvedIdentity => {
  const header = req.header('x-pilotai-account');
  const fromBody = (req.body as { accountToken?: string } | undefined)?.accountToken;

  const verified = verifyToken(header ?? fromBody);
  if (verified) {
    return { ...verified, isDemo: false };
  }

  const demo = demoIdentity();
  if (demo) {
    return { ...demo, isDemo: true };
  }

  throw new Error(
    'No account. Create one first, or set BMONI_DEMO_USER_ID and BMONI_DEMO_WALLET_ID for the shared demo identity.'
  );
};
