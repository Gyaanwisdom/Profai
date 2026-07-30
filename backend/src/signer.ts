import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Hex } from 'viem';

// BMONI's documented path keeps the owner key in a mobile secure element via the
// Flutter/React Native SDK. This is a web demo, so the key lives server-side in
// OWNER_PRIVATE_KEY instead. The signatures themselves are EVM-standard (EIP-191
// for the owner-proof challenge, EIP-712 for money-movement proposals), so the
// API cannot tell the difference — but this is a sandbox-only deviation and must
// never hold a key with real funds behind it.

export type OwnerAccount = {
  address: Hex;
  signMessage: (message: string) => Promise<Hex>;
  signProposal: (payload: unknown) => Promise<Hex>;
};

// The hash sits at different depths depending on whether it came from the
// proposal-creation response or from GET /sign-payload, so search for it.
const findSigningHash = (payload: unknown, depth = 0): Hex | null => {
  if (typeof payload === 'string' && payload.startsWith('0x')) {
    return payload as Hex;
  }

  if (depth > 4 || typeof payload !== 'object' || payload === null) {
    return null;
  }

  const record = payload as Record<string, unknown>;
  if (typeof record.signingPayloadHash === 'string') {
    return record.signingPayloadHash as Hex;
  }

  for (const key of ['signPayload', 'data', 'payload', 'proposal']) {
    const found = findSigningHash(record[key], depth + 1);
    if (found) {
      return found;
    }
  }

  return null;
};

export const createOwnerAccount = (): OwnerAccount => {
  const configured = process.env.OWNER_PRIVATE_KEY?.trim();

  if (!configured) {
    throw new Error(
      'OWNER_PRIVATE_KEY is not set. Run `npm run generate:key --workspace backend` and add the result to backend/.env.'
    );
  }

  const privateKey = (configured.startsWith('0x') ? configured : `0x${configured}`) as Hex;
  const account = privateKeyToAccount(privateKey);

  return {
    address: account.address,

    // Owner-proof challenges return an `eip191Message` that must be signed verbatim.
    signMessage: (message: string) => account.signMessage({ message }),

    // Verified against the sandbox 2026-07-30: proposals are signed as a RAW
    // ECDSA signature over `signingPayloadHash`. The endpoint also returns an
    // EIP-712 `typedData` block, but signing that is rejected with
    // `E101 Signature does not match your registered owner address` — the
    // typedData is descriptive, not what you sign.
    signProposal: async (payload: unknown) => {
      const hash = findSigningHash(payload);

      if (!hash) {
        throw new Error(
          `No signingPayloadHash in sign-payload response: ${JSON.stringify(payload)?.slice(0, 500)}`
        );
      }

      return account.sign({ hash });
    }
  };
};

export const newPrivateKey = (): Hex => generatePrivateKey();
