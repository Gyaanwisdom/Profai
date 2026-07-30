// In-memory session for the demo. The PRD calls for Supabase/Postgres; until
// that exists this holds the one sandbox identity the demo runs against so the
// user and wallet IDs survive between requests. Cleared on restart.

export type DemoSession = {
  bmoniUserId?: string;
  smartWalletId?: string;
  smartWalletAddress?: string;
  withdrawalAccountId?: string;
  lastProposalId?: string;
};

const session: DemoSession = {
  bmoniUserId: process.env.BMONI_DEMO_USER_ID?.trim() || undefined,
  smartWalletId: process.env.BMONI_DEMO_WALLET_ID?.trim() || undefined,
  smartWalletAddress: process.env.BMONI_DEMO_WALLET_ADDRESS?.trim() || undefined
};

export const getSession = (): DemoSession => session;

export const updateSession = (patch: Partial<DemoSession>): DemoSession => {
  Object.assign(session, patch);
  return session;
};

export const requireUserId = (): string => {
  const id = session.bmoniUserId;
  if (!id) {
    throw new Error('No sandbox user yet. POST /api/setup/user first, or set BMONI_DEMO_USER_ID in backend/.env.');
  }
  return id;
};

export const requireWalletId = (): string => {
  const id = session.smartWalletId;
  if (!id) {
    throw new Error('No smart wallet yet. POST /api/setup/wallet first, or set BMONI_DEMO_WALLET_ID in backend/.env.');
  }
  return id;
};
