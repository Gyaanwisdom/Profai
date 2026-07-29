export type BalanceResponse = {
  currency: string;
  amount: number;
  available: number;
};

export type Transaction = {
  id: string;
  date: string;
  description: string;
  amount: number;
  type: 'credit' | 'debit';
};

export type PaymentResponse = {
  paymentId: string;
  status: string;
  message: string;
};

const apiBase = import.meta.env.VITE_API_BASE_URL?.replace(/\/+$|\s+$/g, '') ?? '';

const request = async <T>(path: string, options: RequestInit = {}) => {
  const resolvedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${apiBase}${resolvedPath}`;
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  if (!res.ok) {
    throw new Error(`API request failed: ${res.status}`);
  }
  return (await res.json()) as T;
};

export const linkWallet = () => request<{ loginUrl: string }>('/api/link-wallet');
export const getBalance = () => request<BalanceResponse>('/api/balance');
export const getTransactions = () => request<Transaction[]>('/api/transactions');
export const initiatePayment = (payload: { recipient: string; amount: number }) =>
  request<PaymentResponse>('/api/initiate-payment', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
export const getPaymentStatus = (paymentId: string) =>
  request<PaymentResponse>(`/api/payment-status/${paymentId}`);
