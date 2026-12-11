import type { OrderStatus, PaymentStatus } from '../types';

export interface MidtransConfigResponse {
  configured: boolean;
  clientKey: string;
  isProduction: boolean;
  snapJsUrl: string;
}

export interface MidtransTransactionResponse {
  token: string;
  redirectUrl: string;
  midtransOrderId: string;
  grossAmount: number;
  isProduction?: boolean;
  snapJsUrl?: string;
}

export interface MidtransVerifyResponse {
  midtransOrderId: string;
  transactionId: string;
  paymentType: string;
  transactionStatus: string;
  fraudStatus: string;
  grossAmount: string;
  settlementTime: string;
  paymentStatus: PaymentStatus;
  mappedOrderStatus: OrderStatus;
}

export interface MidtransSnapResult {
  transaction_id?: string;
  order_id?: string;
  payment_type?: string;
  transaction_status?: string;
  status_message?: string;
}

export interface MidtransSnapOutcome {
  outcome: 'success' | 'pending' | 'error' | 'close';
  result?: MidtransSnapResult;
}

declare global {
  interface Window {
    snap?: {
      pay: (
        snapToken: string,
        options?: {
          onSuccess?: (result: MidtransSnapResult) => void;
          onPending?: (result: MidtransSnapResult) => void;
          onError?: (result: MidtransSnapResult) => void;
          onClose?: () => void;
        },
      ) => void;
    };
  }
}

const ALLOWED_SNAP_JS_URLS = new Set([
  'https://app.sandbox.midtrans.com/snap/snap.js',
  'https://app.midtrans.com/snap/snap.js',
]);

export function isAllowedMidtransRedirectUrl(url?: string | null): boolean {
  if (!url) return false;
  return (
    url.startsWith('https://app.sandbox.midtrans.com/') ||
    url.startsWith('https://app.midtrans.com/')
  );
}

export async function fetchMidtransConfig(): Promise<MidtransConfigResponse> {
  const res = await fetch('/api/midtrans/config');
  if (!res.ok) {
    throw new Error('Gagal memuat konfigurasi Midtrans.');
  }
  return (await res.json()) as MidtransConfigResponse;
}

export async function createMidtransTransaction(
  idToken: string,
  orderId: string,
): Promise<MidtransTransactionResponse> {
  const res = await fetch('/api/midtrans/create-transaction', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ orderId }),
  });

  const data = (await res.json().catch(() => ({}))) as MidtransTransactionResponse & {
    error?: string;
  };
  if (!res.ok || !data.token) {
    throw new Error(data.error || 'Gagal membuat transaksi Midtrans.');
  }
  return data;
}

export async function verifyMidtransStatus(
  idToken: string,
  orderId: string,
  midtransOrderId?: string,
): Promise<MidtransVerifyResponse> {
  const res = await fetch('/api/midtrans/verify-status', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ orderId, midtransOrderId }),
  });

  const data = (await res.json().catch(() => ({}))) as MidtransVerifyResponse & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Gagal memeriksa status pembayaran Midtrans.');
  }
  return data;
}

export async function loadMidtransSnapScript(
  snapJsUrl: string,
  clientKey: string,
): Promise<void> {
  if (!ALLOWED_SNAP_JS_URLS.has(snapJsUrl)) {
    throw new Error('URL script Midtrans Snap tidak valid.');
  }
  if (!clientKey) {
    throw new Error('Midtrans Client Key belum dikonfigurasi.');
  }

  const existingScript = document.querySelector<HTMLScriptElement>(
    'script[data-midtrans-snap="true"]',
  );
  if (
    existingScript &&
    existingScript.src === snapJsUrl &&
    existingScript.getAttribute('data-client-key') === clientKey &&
    window.snap
  ) {
    return;
  }

  if (existingScript) {
    existingScript.remove();
  }

  await new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = snapJsUrl;
    script.setAttribute('data-client-key', clientKey);
    script.setAttribute('data-midtrans-snap', 'true');
    script.async = true;
    script.onload = () => {
      if (window.snap) {
        resolve();
      } else {
        reject(new Error('Midtrans Snap gagal diinisialisasi.'));
      }
    };
    script.onerror = () => {
      reject(new Error('Gagal memuat script pembayaran Midtrans Snap.'));
    };
    document.head.appendChild(script);
  });
}

export async function openMidtransSnap(
  snapToken: string,
  config: MidtransConfigResponse,
): Promise<MidtransSnapOutcome> {
  await loadMidtransSnapScript(config.snapJsUrl, config.clientKey);
  if (!window.snap) {
    throw new Error('Midtrans Snap tidak tersedia.');
  }

  return await new Promise<MidtransSnapOutcome>((resolve) => {
    try {
      window.snap!.pay(snapToken, {
        onSuccess: (result) => resolve({ outcome: 'success', result }),
        onPending: (result) => resolve({ outcome: 'pending', result }),
        onError: (result) => resolve({ outcome: 'error', result }),
        onClose: () => resolve({ outcome: 'close' }),
      });
    } catch (err) {
      resolve({
        outcome: 'error',
        result: {
          status_message: err instanceof Error ? err.message : 'Gagal membuka Midtrans Snap.',
        },
      });
    }
  });
}
