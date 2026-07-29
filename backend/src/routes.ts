import { Router, Request, Response } from 'express';
import { createHmac, timingSafeEqual } from 'crypto';
import { confirmSandboxPayment, fetchBalance, fetchTransactions, getSandboxAuthLink, initiateSandboxPayment } from './bmoni.js';

const router = Router();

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

router.get('/status', (_req: Request, res: Response) => {
  res.json({ status: 'ok', message: 'Backend is running' });
});

router.get('/link-wallet', async (_req: Request, res: Response) => {
  const result = await getSandboxAuthLink();
  res.json(result);
});

router.get('/balance', async (_req: Request, res: Response) => {
  const result = await fetchBalance();
  res.json(result);
});

router.get('/transactions', async (_req: Request, res: Response) => {
  const result = await fetchTransactions();
  res.json(result);
});

router.post('/initiate-payment', async (req: Request, res: Response) => {
  const { recipient, amount } = req.body as { recipient?: string; amount?: number };
  if (!recipient || !amount) {
    return res.status(400).json({ error: 'recipient and amount are required' });
  }

  const result = await initiateSandboxPayment(recipient, amount);
  return res.json(result);
});

router.get('/payment-status/:paymentId', async (req: Request, res: Response) => {
  const { paymentId } = req.params;
  const result = await confirmSandboxPayment(paymentId);
  res.json(result);
});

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

  const event = req.body;
  console.log('Verified webhook event:', event);
  // TODO: map event types to payment updates, reconciliation, or notifications.
  return res.status(200).json({ received: true });
});

export default router;
