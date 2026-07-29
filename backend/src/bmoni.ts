export type SandboxBalance = {
  currency: string;
  amount: number;
  available: number;
};

export type SandboxTransaction = {
  id: string;
  date: string;
  description: string;
  amount: number;
  type: 'credit' | 'debit';
};

export type SandboxPaymentResponse = {
  paymentId: string;
  status: string;
  message: string;
};

const baseUrl = process.env.BMONI_BASE_URL ?? 'https://embedded-dev.bmoni.com';
const apiKey = process.env.BMONI_API_KEY;
const fallbackAuthUrl = 'https://embedded-dev.bmoni.com/docs';

const callBmoniApi = async <T>(path: string, options: RequestInit = {}): Promise<T> => {
  if (!apiKey) {
    throw new Error('BMONI_API_KEY is not configured. Falling back to sandbox mock data.');
  }

  const response = await fetch(`${baseUrl}${path}`, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...((options.headers ?? {}) as Record<string, string>)
    },
    ...options
  });

  if (!response.ok) {
    throw new Error(`BMONI request failed: ${response.status}`);
  }

  return (await response.json()) as T;
};

export const getSandboxAuthLink = async (): Promise<{ loginUrl: string }> => {
  if (!apiKey) {
    return {
      loginUrl: fallbackAuthUrl
    };
  }

  // In a production integration, this would use a server-side flow to generate
  // an authorization URL with the correct redirect URI and client credentials.
  return {
    loginUrl: fallbackAuthUrl
  };
};

export const fetchBalance = async (): Promise<SandboxBalance> => {
  if (!apiKey) {
    return {
      currency: 'NGN',
      amount: 14250,
      available: 9380
    };
  }

  return callBmoniApi<SandboxBalance>('/accounts/balance');
};

export const fetchTransactions = async (): Promise<SandboxTransaction[]> => {
  if (!apiKey) {
    return [
      { id: 'tx_001', date: '2026-07-27', description: 'POS sale', amount: 8000, type: 'credit' },
      { id: 'tx_002', date: '2026-07-28', description: 'Supplier payout', amount: 2500, type: 'debit' },
      { id: 'tx_003', date: '2026-07-29', description: 'Airtime purchase', amount: 750, type: 'debit' }
    ];
  }

  return callBmoniApi<SandboxTransaction[]>('/accounts/transactions');
};

export const initiateSandboxPayment = async (recipient: string, amount: number): Promise<SandboxPaymentResponse> => {
  if (!apiKey) {
    return {
      paymentId: `sandbox_pay_${Date.now()}`,
      status: 'pending',
      message: `Payment request for ${amount} NGN submitted to ${recipient}.`
    };
  }

  return callBmoniApi<SandboxPaymentResponse>('/payments', {
    method: 'POST',
    body: JSON.stringify({ recipient, amount })
  });
};

export const confirmSandboxPayment = async (paymentId: string): Promise<SandboxPaymentResponse> => {
  if (!apiKey) {
    return {
      paymentId,
      status: 'confirmed',
      message: 'Sandbox payment confirmed successfully.'
    };
  }

  return callBmoniApi<SandboxPaymentResponse>(`/payments/${paymentId}`);
};
