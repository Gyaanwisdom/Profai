import 'dotenv/config';
import * as bmoni from './bmoni.js';

// Provisions the sandbox identity the demo runs against, in BMONI's required
// order. Re-runnable: pass an existing user id to skip straight to the wallet.
//
//   npm run setup:sandbox --workspace backend -- --first-name Ada \
//     --email ada+pilotai@example.com --phone +2348012345678
//
//   npm run setup:sandbox --workspace backend -- --user-id <bmoniUserId>

const args = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};

const show = (label: string, value: unknown) =>
  console.log(`\n${label}\n${JSON.stringify(value, null, 2)}`);

const main = async () => {
  if (!bmoni.isConfigured()) {
    throw new Error('BMONI_API_KEY is not set in backend/.env');
  }

  const firstName = arg('first-name');
  const email = arg('email');
  const phoneNumber = arg('phone');

  // Explicit creation args win. Falling back to BMONI_DEMO_USER_ID first would
  // silently reuse the old identity and ignore the number you asked to register.
  const wantsNewUser = Boolean(firstName || email || phoneNumber);
  let userId = wantsNewUser ? undefined : arg('user-id') ?? process.env.BMONI_DEMO_USER_ID?.trim();

  if (!userId) {
    if (!firstName || !email || !phoneNumber) {
      throw new Error('Provide --first-name, --email and --phone (or --user-id to reuse a user).');
    }

    const user = await bmoni.createUser({ firstName, email, phoneNumber });
    userId = user.bmoniUserId;
    show('1. user created', user);
    console.log(`   funding is matched against ${phoneNumber} — give BMONI staff that number`);
  } else {
    console.log(`1. reusing user ${userId}`);
  }

  // A user can only hold one CNGN wallet, so reuse rather than re-create.
  const existing = await bmoni.listWallets(userId).catch(() => [] as bmoni.SmartWallet[]);
  const wallet = existing.length
    ? existing[0]
    : await bmoni.createSmartWallet(userId, 'CNGN');

  show(existing.length ? '2. reusing existing smart wallet' : '2. smart wallet created', wallet);

  const before = await bmoni.getOnboardingStatus(userId);
  show('3. onboarding status', before);

  const onboarding = await bmoni.startNigeriaOnboarding(userId, {
    bvn: '22222222222',
    ngnWalletAddress: wallet.address,
    ngnWalletIndex: 0
  });
  show('4. nigeria rail activation', onboarding);

  console.log('\nAdd these to backend/.env:');
  console.log(`BMONI_DEMO_USER_ID=${userId}`);
  console.log(`BMONI_DEMO_WALLET_ID=${wallet.id}`);
  console.log(`BMONI_DEMO_WALLET_ADDRESS=${wallet.address}`);
};

main().catch((error) => {
  if (error instanceof bmoni.BmoniError) {
    console.error(`\nFAILED ${error.status} on ${error.path}`);
    console.error(JSON.stringify(error.body, null, 2));
  } else {
    console.error('\nFAILED:', error instanceof Error ? error.message : error);
  }
  process.exit(1);
});
