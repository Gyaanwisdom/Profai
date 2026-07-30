import { createOwnerAccount } from './signer.js';

// Client for the BMONI Embedded sandbox API.
//
// Two things the PRD got wrong and this module corrects:
//   1. Auth is a partner-level `x-api-key` header. There is no OAuth or JWT.
//   2. Endpoint paths already contain /v1, so BMONI_BASE_URL must not repeat it.
//
// Calls must follow the documented order — create user, create wallet, KYC,
// activate the NGN rail, fund, then read or move money. Out-of-order calls fail.

export type BmoniUser = {
  bmoniUserId: string;
  firstName?: string;
  email?: string;
  phoneNumber?: string;
};

export type SmartWallet = {
  id: string;
  // The API returns `walletAddress`; `address` is normalised on for convenience.
  walletAddress: string;
  address: string;
  currency?: string;
  isActive?: boolean;
};

export type WalletBalance = {
  smartWalletId: string;
  currency: string;
  // Decimal string, and the field is `balance` — not `amount`.
  balance: string;
  error?: string | null;
};

export type WalletTransaction = {
  id: string;
  createdAt?: string;
  description?: string;
  amount: string;
  currency?: string;
  direction?: 'credit' | 'debit';
  status?: string;
};

export type TransactionPage = {
  transactions: WalletTransaction[];
  page: number;
  perPage: number;
  total: number;
  hasNextPage: boolean;
};

export type OnboardingStatus = {
  currency?: string;
  status?: string;
  active?: boolean;
  [key: string]: unknown;
};

export type NigerianBank = {
  bankName: string;
  bankCode: string;
};

export type VerifiedAccount = {
  accountNumber: string;
  // Docs call this `accountHolderName`; the API returns `accountName`.
  accountName: string;
  bankName: string;
  bankCode: string;
};

export type WithdrawalAccount = {
  id: string;
  accountNumber: string;
  bankName: string;
  accountHolderName: string;
};

export type OfframpProposal = {
  proposalId: string;
  status: string;
  [key: string]: unknown;
};

export class BmoniError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly path: string,
    readonly body: unknown
  ) {
    super(message);
    this.name = 'BmoniError';
  }
}

// Read env lazily. Reading at module scope evaluates before dotenv.config() has
// run, which silently left the key undefined and forced every call onto mocks.
const config = () => {
  const apiKey = process.env.BMONI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('BMONI_API_KEY is not configured. Add it to backend/.env before making sandbox calls.');
  }

  return {
    apiKey,
    baseUrl: (process.env.BMONI_BASE_URL?.trim() || 'https://embedded-dev.bmoni.com').replace(/\/+$/, '')
  };
};

export const isConfigured = (): boolean => Boolean(process.env.BMONI_API_KEY?.trim());

const request = async <T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> => {
  const { apiKey, baseUrl } = config();
  const method = options.method ?? 'GET';

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'x-api-key': apiKey,
      'Content-Type': 'application/json'
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });

  const raw = await response.text();
  let parsed: unknown = raw;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    // Leave the raw text in place so the error surfaces something readable.
  }

  if (!response.ok) {
    throw new BmoniError(
      `BMONI ${method} ${path} failed with ${response.status}`,
      response.status,
      path,
      parsed
    );
  }

  return parsed as T;
};

// Responses arrive under varying single-key envelopes — POST /v1/users returns
// { user: {...} }, others use { data: ... }. Unwrap to a stable shape.
const unwrap = <T>(value: unknown, ...keys: string[]): T => {
  if (!value || typeof value !== 'object') {
    return value as T;
  }

  const record = value as Record<string, unknown>;
  for (const key of [...keys, 'data']) {
    if (record[key] !== undefined) {
      return record[key] as T;
    }
  }

  return value as T;
};

/* ------------------------------------------------------------------ */
/* Step 1 — user                                                       */
/* ------------------------------------------------------------------ */

export const createUser = async (input: {
  firstName: string;
  email: string;
  phoneNumber: string;
}): Promise<BmoniUser> => {
  const result = await request<unknown>('/v1/users', { method: 'POST', body: input });

  // The payload carries both `id` and `bmoniUserId`. Every downstream path
  // segment uses bmoniUserId — `id` is the partner-side record and 404s.
  return unwrap<BmoniUser>(result, 'user');
};

/* ------------------------------------------------------------------ */
/* Step 2 — smart wallet (owner-proof challenge, then create-managed)  */
/* ------------------------------------------------------------------ */

type OwnerProofChallenge = {
  challengeId: string;
  groupId?: string;
  // Docs call this `eip191Message`; the sandbox actually returns `message`.
  message?: string;
  eip191Message?: string;
  expiresAt?: string;
};

// Wallet endpoints take CNGN, not NGN, as the wallet currency.
export const createSmartWallet = async (userId: string, currency = 'CNGN'): Promise<SmartWallet> => {
  const owner = createOwnerAccount();

  const challenge = unwrap<OwnerProofChallenge>(
    await request<unknown>(`/v1/users/${userId}/smart-wallets/owner-proof-challenges`, {
      method: 'POST',
      body: { currency, userOwnerAddress: owner.address }
    }),
    'challenge'
  );

  const message = challenge.message ?? challenge.eip191Message;
  if (!message) {
    throw new Error(`Owner-proof challenge returned no message to sign: ${JSON.stringify(challenge)}`);
  }

  // Must be signed by the same keypair that produced userOwnerAddress, and the
  // challenge expires in ~10 minutes, so sign and submit without pausing.
  const ownerProofSignature = await owner.signMessage(message);

  const wallet = await request<unknown>(`/v1/users/${userId}/smart-wallets/create-managed`, {
    method: 'POST',
    body: {
      currency,
      userOwnerAddress: owner.address,
      ownerProofChallengeId: challenge.challengeId,
      ownerProofSignature
      // The challenge also returns groupId, but create-managed rejects unknown
      // properties outright — sending it fails with 400.
    }
  });

  return normaliseWallet(unwrap<SmartWallet>(wallet, 'smartWallet', 'wallet'));
};

const normaliseWallet = (wallet: SmartWallet): SmartWallet => ({
  ...wallet,
  address: wallet.walletAddress ?? wallet.address
});

/* ------------------------------------------------------------------ */
/* Steps 3 & 4 — KYC status and the Nigerian rail                      */
/* ------------------------------------------------------------------ */

export const getOnboardingStatus = async (userId: string): Promise<OnboardingStatus> =>
  unwrap<OnboardingStatus>(await request<unknown>(`/v1/users/${userId}/onboarding/status`));

// Sandbox BVN is 22222222222 — never submit a real one. The wallet fields are
// named ngnWalletAddress / ngnWalletIndex here, not walletAddress / walletIndex.
export const startNigeriaOnboarding = async (
  userId: string,
  input: { bvn: string; ngnWalletAddress: string; ngnWalletIndex: number }
): Promise<OnboardingStatus> =>
  unwrap<OnboardingStatus>(
    await request<unknown>(`/v1/users/${userId}/onboarding/start-nigeria`, {
      method: 'POST',
      body: input
    })
  );

/* ------------------------------------------------------------------ */
/* Step 5 — read wallet data                                           */
/* ------------------------------------------------------------------ */

export const listWallets = async (userId: string): Promise<SmartWallet[]> => {
  const wallets = unwrap<SmartWallet[]>(
    await request<unknown>(`/v1/users/${userId}/smart-wallets/account/wallets`),
    'wallets',
    'smartWallets'
  );

  return Array.isArray(wallets) ? wallets.map(normaliseWallet) : [];
};

export const getBalances = async (userId: string): Promise<WalletBalance[]> => {
  const balances = unwrap<WalletBalance[]>(
    await request<unknown>(`/v1/users/${userId}/smart-wallets/account/balances`),
    'balances'
  );

  return Array.isArray(balances) ? balances : [];
};

// The quick start documents /smart-wallets/account/transactions, but that route
// rejects every form of smartWalletId. The working path nests the wallet id.
export const getTransactions = async (
  userId: string,
  smartWalletId: string,
  options: { page?: number; perPage?: number } = {}
): Promise<TransactionPage> => {
  const query = new URLSearchParams({
    page: String(options.page ?? 1),
    perPage: String(options.perPage ?? 50)
  });

  const page = await request<TransactionPage>(
    `/v1/users/${userId}/smart-wallets/${smartWalletId}/transactions?${query}`
  );

  return { ...page, transactions: page.transactions ?? [] };
};

export const getDepositAccount = async (userId: string, currency = 'NGN'): Promise<unknown> =>
  unwrap(await request<unknown>(`/v1/users/${userId}/bank-accounts/deposit-accounts/${currency}`), 'accounts');

/* ------------------------------------------------------------------ */
/* Money movement — the NGN offramp                                    */
/*                                                                     */
/* There is no simple POST /payments. Paying out is: list banks →      */
/* verify account → register withdrawal account → create proposal →    */
/* sign the EIP-712 payload → poll until COMPLETED.                    */
/* ------------------------------------------------------------------ */

export const listNigerianBanks = async (userId: string): Promise<NigerianBank[]> => {
  const banks = unwrap<NigerianBank[]>(
    await request<unknown>(`/v1/users/${userId}/bank-accounts/nigerian-banks`),
    'banks'
  );

  return Array.isArray(banks) ? banks : [];
};

export const verifyNigerianAccount = async (
  userId: string,
  input: { accountNumber: string; bankCode: string }
): Promise<VerifiedAccount> =>
  unwrap<VerifiedAccount>(
    await request<unknown>(`/v1/users/${userId}/bank-accounts/verify-nigerian-account`, {
      method: 'POST',
      body: input
    })
  );

export const registerWithdrawalAccount = async (
  userId: string,
  input: { accountNumber: string; bankCode: string; bankName: string; accountHolderName: string }
): Promise<WithdrawalAccount> =>
  unwrap<WithdrawalAccount>(
    await request<unknown>(`/v1/users/${userId}/bank-accounts/withdrawal-accounts/nigeria`, {
      method: 'POST',
      body: input
    })
  );

// Two routes create the same OFFRAMP_BANK_NIGERIA proposal:
//
//   POST /smart-wallets/{id}/offramp/nigeria   — gated on KYC review; 409 E201
//   POST /withdrawal/wallet/nigeria            — not gated; returns 200
//
// Verified against the sandbox 2026-07-30. Use the ungated route; it returns the
// proposal with its sign payload inline, saving the extra GET.
export const createOfframpProposal = async (
  userId: string,
  smartWalletId: string,
  input: { bankAccountId: string; fromAmount: string }
): Promise<OfframpProposal> =>
  unwrap<OfframpProposal>(
    await request<unknown>(`/v1/users/${userId}/withdrawal/wallet/nigeria`, {
      method: 'POST',
      body: {
        sourceSmartWalletId: smartWalletId,
        bankAccountId: input.bankAccountId,
        fromAmount: input.fromAmount
      }
    }),
    'proposal'
  );

export const getProposal = async (userId: string, proposalId: string): Promise<OfframpProposal> =>
  unwrap<OfframpProposal>(await request<unknown>(`/v1/users/${userId}/smart-wallets/proposals/${proposalId}`));

export const signProposal = async (userId: string, proposalId: string): Promise<OfframpProposal> => {
  const owner = createOwnerAccount();

  const payload = await request<unknown>(
    `/v1/users/${userId}/smart-wallets/proposals/${proposalId}/sign-payload`
  );

  const signature = await owner.signProposal(unwrap(payload));

  return unwrap<OfframpProposal>(
    await request<unknown>(`/v1/users/${userId}/smart-wallets/proposals/${proposalId}/sign`, {
      method: 'POST',
      body: { signature }
    })
  );
};
