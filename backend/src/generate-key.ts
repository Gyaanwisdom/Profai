import { privateKeyToAccount } from 'viem/accounts';
import { newPrivateKey } from './signer.js';

// Mints the sandbox owner keypair. Copy the private key into backend/.env as
// OWNER_PRIVATE_KEY; the address is what BMONI will register as the wallet owner.
const privateKey = newPrivateKey();
const { address } = privateKeyToAccount(privateKey);

console.log(`OWNER_PRIVATE_KEY=${privateKey}`);
console.log(`# owner address: ${address}`);
