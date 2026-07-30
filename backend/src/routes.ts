import { Router, Request, Response, NextFunction } from 'express';
import { createHmac, timingSafeEqual } from 'crypto';
import * as bmoni from './bmoni.js';
import { BmoniError } from './bmoni.js';
import * as ai from './ai.js';
import { buildForecast, simulate } from './forecast.js';
import { buildLedger, manualNet, normaliseEntries } from './ledger.js';
import {
  detectRiskSignals,
  evaluatePolicies,
  savingsGoal,
  supplierIntelligence,
  type Policy
} from './insights.js';
import { LANGUAGES, processVoiceNote, type SpokenLanguage } from './voice.js';
import { issueToken, normalisePhone, resolveIdentity } from './account.js';

const router = Router();

// Every handler talks to the live sandbox. Nothing falls back to sample data —
// a failed call must look failed, otherwise the demo silently shows fiction.
const handle =
  (fn: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await fn(req, res);
      if (!res.headersSent) {
        res.json(result);
      }
    } catch (error) {
      next(error);
    }
  };

const verifyWebhookSignature = (req: Request, secret: string): boolean => {
  const signature = req.header('x-bmoni-signature');
  const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody;

  if (!signature || !rawBody) {
    return false;
  }

  const computed = createHmac('sha256', secret).update(rawBody).digest('hex');
  try {
    return timingSafeEqual(Buffer.from(computed), Buffer.from(signature));
  } catch {
    return false;
  }
};

router.get('/status', (req: Request, res: Response) => {
  let account: { firstName: string; smartWalletAddress: string; isDemo: boolean } | null = null;
  try {
    const id = resolveIdentity(req);
    account = { firstName: id.firstName, smartWalletAddress: id.smartWalletAddress, isDemo: id.isDemo };
  } catch {
    account = null;
  }

  res.json({
    status: 'ok',
    bmoniConfigured: bmoni.isConfigured(),
    signerConfigured: Boolean(process.env.OWNER_PRIVATE_KEY?.trim()),
    aiConfigured: ai.isAiConfigured(),
    account
  });
});

/* ---------------------------------------------------------------- */
/* Accounts                                                          */
/*                                                                   */
/* One PilotAI account is one BMONI user with its own smart wallet.  */
/* BMONI is the identity and KYC rail, so there is no second one to  */
/* maintain — and every record, forecast and payout is attributable  */
/* to a real BMONI user rather than a shared demo wallet.            */
/* ---------------------------------------------------------------- */

router.post(
  '/account',
  handle(async (req) => {
    const { firstName, email, phoneNumber } = req.body as Record<string, string>;

    if (!firstName?.trim() || !phoneNumber?.trim()) {
      throw new BmoniError('firstName and phoneNumber are required', 400, '/account', null);
    }

    // BMONI requires a unique email per user; derive one when none is given so
    // an owner is never blocked by not having an email address.
    const phone = normalisePhone(phoneNumber);

    // BMONI accepts any E.164-shaped string, so "+123" would create a real but
    // unusable account — test funding is matched against this number.
    if (phone.replace(/\D/g, '').length < 10) {
      throw new BmoniError(
        'That phone number looks too short. Use the number you can be reached on, e.g. 08012345678.',
        400,
        '/account',
        null
      );
    }
    const resolvedEmail =
      email?.trim() || `pilotai.${phone.replace(/\D/g, '')}.${Date.now()}@example.com`;

    // The documented order matters — calls fail out of sequence.
    const user = await bmoni.createUser({
      firstName: firstName.trim(),
      email: resolvedEmail,
      phoneNumber: phone
    });

    const wallet = await bmoni.createSmartWallet(user.bmoniUserId, 'CNGN');

    // Best-effort: the NGN rail is needed to move money, but an account is still
    // useful for records and forecasting if activation is unavailable.
    let railStarted = false;
    try {
      await bmoni.startNigeriaOnboarding(user.bmoniUserId, {
        bvn: '22222222222',
        ngnWalletAddress: wallet.address,
        ngnWalletIndex: 0
      });
      railStarted = true;
    } catch {
      railStarted = false;
    }

    const identity = {
      bmoniUserId: user.bmoniUserId,
      smartWalletId: wallet.id,
      smartWalletAddress: wallet.address,
      firstName: firstName.trim()
    };

    return {
      account: identity,
      // Signed server-side; the client replays it and cannot forge another.
      accountToken: issueToken(identity),
      railStarted,
      phoneNumber: phone,
      fundingNote: `Ask BMONI staff to credit test funds against ${phone}.`
    };
  })
);

router.get(
  '/account',
  handle(async (req) => {
    const id = resolveIdentity(req);
    return {
      firstName: id.firstName,
      bmoniUserId: id.bmoniUserId,
      smartWalletAddress: id.smartWalletAddress,
      isDemo: id.isDemo,
      onboarding: await bmoni.getOnboardingStatus(id.bmoniUserId)
    };
  })
);

/* ---------------------------------------------------------------- */
/* Reads — normalised to the shapes the frontend already consumes    */
/* ---------------------------------------------------------------- */

router.get(
  '/balance',
  handle(async (req) => {
    const balances = await bmoni.getBalances(resolveIdentity(req).bmoniUserId);

    // Wallets are created as CNGN but the balance reports its currency as NGN.
    const primary = balances.find((entry) => /^C?NGN$/i.test(entry.currency ?? '')) ?? balances[0];
    const amount = Number(primary?.balance ?? 0);

    return {
      currency: primary?.currency ?? 'NGN',
      amount,
      available: amount,
      source: 'live',
      balances
    };
  })
);

router.get(
  '/transactions',
  handle(async (req) => {
    const identity = resolveIdentity(req);
    const page = await bmoni.getTransactions(identity.bmoniUserId, identity.smartWalletId);

    return page.transactions.map((tx) => ({
      id: tx.id,
      date: tx.createdAt ?? '',
      description: tx.description ?? tx.status ?? 'Wallet activity',
      amount: Number(tx.amount ?? 0),
      type: tx.direction === 'credit' ? 'credit' : 'debit'
    }));
  })
);

router.get(
  '/wallets',
  handle(async (req) => bmoni.listWallets(resolveIdentity(req).bmoniUserId))
);

router.get(
  '/deposit-account',
  handle(async (req) => bmoni.getDepositAccount(resolveIdentity(req).bmoniUserId, 'NGN'))
);

/* ---------------------------------------------------------------- */
/* Intelligence — forecast, then the AI brief on top of it           */
/*                                                                    */
/* These are POSTs because the owner's records travel in the body.    */
/* The browser owns the ledger, so the API stays a pure function of   */
/* its input and can run on a serverless instance with no state.      */
/* ---------------------------------------------------------------- */

// Shared by every intelligence route: real balance + merged ledger + forecast.
const loadForecast = async (req: Request) => {
  const { bmoniUserId: userId, smartWalletId: walletId } = resolveIdentity(req);
  const manual = normaliseEntries((req.body as { entries?: unknown } | null)?.entries);

  const [balances, entries] = await Promise.all([
    bmoni.getBalances(userId),
    buildLedger(userId, walletId, manual)
  ]);

  const primary = balances.find((entry) => /^C?NGN$/i.test(entry.currency ?? '')) ?? balances[0];
  const walletBalance = Number(primary?.balance ?? 0);

  // Manual entries represent money the wallet never saw (cash sales, cash
  // expenses), so the position the owner actually has is wallet + manual net.
  return {
    entries,
    forecast: buildForecast(entries, walletBalance + manualNet(manual)),
    walletBalance
  };
};

router.post(
  '/forecast',
  handle(async (req) => {
    const { forecast, walletBalance, entries } = await loadForecast(req);
    const body = (req.body ?? {}) as { policy?: Policy; savingsTarget?: number };

    const suppliers = supplierIntelligence(entries, forecast);

    return {
      ...forecast,
      walletBalance,
      entries,
      source: 'live',
      riskSignals: detectRiskSignals(entries),
      suppliers,
      policyBreaches: body.policy ? evaluatePolicies(entries, body.policy, suppliers) : [],
      savings: body.savingsTarget ? savingsGoal(forecast, Number(body.savingsTarget)) : null
    };
  })
);

router.post(
  '/brief',
  handle(async (req) => {
    const { forecast, entries } = await loadForecast(req);

    if (forecast.confidence === 'none') {
      throw new BmoniError(
        'No transaction history yet — add your sales and expenses first.',
        400,
        '/brief',
        null
      );
    }

    const started = Date.now();
    const brief = await ai.generateBrief(forecast, entries);

    return { brief, forecast, generatedInMs: Date.now() - started };
  })
);

/* ---------------------------------------------------------------- */
/* Voice — accessibility for owners who would never type a ledger    */
/* ---------------------------------------------------------------- */

router.get('/voice/languages', (_req: Request, res: Response) => {
  res.json({ languages: LANGUAGES, available: Boolean(process.env.GROQ_API_KEY?.trim()) });
});

router.post(
  '/voice',
  handle(async (req) => {
    const { audio, mimeType, language } = req.body as {
      audio?: string;
      mimeType?: string;
      language?: string;
    };

    if (!audio) {
      throw new BmoniError('audio (base64) is required', 400, '/voice', null);
    }

    const supported = LANGUAGES.map((l) => l.code);
    const chosen = (supported as string[]).includes(language ?? '')
      ? (language as SpokenLanguage)
      : 'en';

    // Strip a data: URL prefix if the browser sent one.
    const payload = Buffer.from(audio.replace(/^data:[^;]+;base64,/, ''), 'base64');

    if (payload.length < 1000) {
      throw new BmoniError('That recording was too short to hear anything.', 400, '/voice', null);
    }

    const started = Date.now();
    const result = await processVoiceNote(payload, mimeType || 'audio/webm', chosen);

    return { ...result, tookMs: Date.now() - started };
  })
);

// Decision support: what happens *if* — answered before the money moves.
router.post(
  '/simulate',
  handle(async (req) => {
    const { amount, direction } = req.body as { amount?: number | string; direction?: string };
    const value = Number(amount);

    if (!Number.isFinite(value) || value <= 0) {
      throw new BmoniError('A positive amount is required', 400, '/simulate', null);
    }

    const { forecast, entries } = await loadForecast(req);
    return {
      scenario: simulate(forecast, entries, {
        amount: value,
        direction: direction === 'in' ? 'in' : 'out'
      }),
      forecast
    };
  })
);

router.post(
  '/ask',
  handle(async (req) => {
    const { question } = req.body as { question?: string };
    if (!question?.trim()) {
      throw new BmoniError('question is required', 400, '/ask', null);
    }

    const { forecast, entries } = await loadForecast(req);
    return { answer: await ai.answerQuestion(question, forecast, entries) };
  })
);

/* ---------------------------------------------------------------- */
/* Payout — the NGN offramp, six calls behind one endpoint           */
/* ---------------------------------------------------------------- */

router.get(
  '/banks',
  handle(async (req) => bmoni.listNigerianBanks(resolveIdentity(req).bmoniUserId))
);

router.post(
  '/payout/verify',
  handle(async (req) => {
    const { accountNumber, bankCode } = req.body as Record<string, string>;
    if (!accountNumber || !bankCode) {
      throw new BmoniError('accountNumber and bankCode are required', 400, '/payout/verify', null);
    }

    return bmoni.verifyNigerianAccount(resolveIdentity(req).bmoniUserId, { accountNumber, bankCode });
  })
);

// AI recommendations are advisory only — this runs solely on an explicit,
// user-confirmed request, never automatically off the back of a suggestion.
router.post(
  '/payout',
  handle(async (req) => {
    const { accountNumber, bankCode, bankName, amount, confirmed } = req.body as {
      accountNumber?: string;
      bankCode?: string;
      bankName?: string;
      amount?: number | string;
      confirmed?: boolean;
    };

    if (!confirmed) {
      throw new BmoniError('Payout requires explicit user confirmation', 400, '/payout', null);
    }
    if (!accountNumber || !bankCode || !amount) {
      throw new BmoniError('accountNumber, bankCode and amount are required', 400, '/payout', null);
    }

    const userId = resolveIdentity(req).bmoniUserId;
    const walletId = resolveIdentity(req).smartWalletId;

    // Note: the sandbox resolves a name for any well-formed account number, so
    // this confirms reachability of the endpoint, not that the payee is real.
    const verified = await bmoni.verifyNigerianAccount(userId, { accountNumber, bankCode });

    const account = await bmoni.registerWithdrawalAccount(userId, {
      accountNumber,
      bankCode,
      bankName: bankName ?? verified.bankName,
      accountHolderName: verified.accountName
    });

    const proposal = await bmoni.createOfframpProposal(userId, walletId, {
      bankAccountId: account.id,
      fromAmount: String(amount)
    });

    const signed = await bmoni.signProposal(userId, proposal.proposalId);

    return { proposalId: proposal.proposalId, status: signed.status ?? proposal.status, recipient: verified, signed };
  })
);

router.get(
  '/payout/:proposalId',
  handle(async (req) => bmoni.getProposal(resolveIdentity(req).bmoniUserId, req.params.proposalId))
);

/* ---------------------------------------------------------------- */
/* Webhook                                                           */
/* ---------------------------------------------------------------- */

// Documented events are onboarding-related (employee.linked, onboarding.completed,
// onboarding.failed, kyc.action_required). Payment completion is NOT delivered by
// webhook — poll GET /api/payout/:proposalId for that.
router.post('/webhook', (req: Request, res: Response) => {
  const webhookSecret = process.env.BMONI_WEBHOOK_SECRET;

  if (!webhookSecret) {
    console.warn('Webhook secret not configured. Rejecting webhook.');
    return res.status(500).json({ error: 'Webhook secret is not configured' });
  }

  if (!verifyWebhookSignature(req, webhookSecret)) {
    console.warn('Invalid webhook signature');
    return res.status(401).json({ error: 'Invalid signature' });
  }

  console.log('Verified webhook event:', req.body);
  return res.status(200).json({ received: true });
});

// Surface sandbox failures with their real status and body so problems are
// diagnosable in the room instead of collapsing into a generic 500.
router.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof BmoniError) {
    console.error(`BMONI error ${error.status} on ${error.path}:`, error.body);

    // BMONI returns { errors: [{ message }] } or { message }. Showing "failed
    // with 400" tells the owner nothing they can act on; the field-level text
    // does.
    const body = error.body as
      | { errors?: Array<{ message?: string }>; message?: string | string[] }
      | null;
    const detail =
      body?.errors?.map((e) => e.message).filter(Boolean).join('; ') ||
      (Array.isArray(body?.message) ? body?.message.join('; ') : body?.message);

    return res.status(error.status === 400 ? 400 : 502).json({
      error: detail || error.message,
      status: error.status,
      path: error.path,
      details: error.body
    });
  }

  const message = error instanceof Error ? error.message : 'Unexpected error';
  console.error('Request failed:', error);
  return res.status(500).json({ error: message });
});

export default router;
