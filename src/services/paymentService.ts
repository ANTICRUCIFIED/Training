import { auth } from '../firebase';
import type { CustomAudienceCurrency, CustomAudienceRecord } from '../types';

export interface RazorpayGatewayStatus {
  configured: boolean;
  keyId?: string;
}

export interface RazorpayOrderResult {
  ok: boolean;
  orderId?: string;
  amountSubunits?: number;
  amount?: number;
  currency?: CustomAudienceCurrency;
  keyId?: string;
  code?: string;
  error?: string;
}

export interface RazorpayVerifyResult {
  ok: boolean;
  verified?: boolean;
  orderId?: string;
  paymentId?: string;
  verificationSignature?: string;
  code?: string;
  error?: string;
}

interface RazorpayCheckoutInstance {
  open: () => void;
}

interface RazorpayWindow {
  Razorpay?: new (options: Record<string, unknown>) => RazorpayCheckoutInstance;
}

let razorpayScriptPromise: Promise<void> | null = null;

function loadRazorpayCheckoutScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Razorpay Checkout requires a browser environment.'));
  }
  const win = window as unknown as RazorpayWindow;
  if (typeof win.Razorpay === 'function') {
    return Promise.resolve();
  }
  if (razorpayScriptPromise) {
    return razorpayScriptPromise;
  }

  razorpayScriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => {
      if (typeof (window as unknown as RazorpayWindow).Razorpay === 'function') {
        resolve();
      } else {
        razorpayScriptPromise = null;
        reject(new Error('Razorpay Checkout SDK loaded without initializing.'));
      }
    };
    script.onerror = () => {
      razorpayScriptPromise = null;
      reject(new Error('Unable to load Razorpay Checkout script. Check your internet connection.'));
    };
    document.head.appendChild(script);
  });

  return razorpayScriptPromise;
}

export async function fetchRazorpayStatus(): Promise<RazorpayGatewayStatus> {
  try {
    const res = await fetch('/api/payments/razorpay/status', { method: 'GET' });
    if (!res.ok) return { configured: false };
    const data = (await res.json()) as { configured?: boolean; keyId?: string };
    return {
      configured: Boolean(data.configured),
      keyId: data.keyId,
    };
  } catch {
    return { configured: false };
  }
}

export async function createRazorpayOrder(params: {
  audienceId: string;
  audienceName: string;
  amount: number;
  currency: CustomAudienceCurrency;
  paymentMode: string;
}): Promise<RazorpayOrderResult> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return { ok: false, code: 'UNAUTHENTICATED', error: 'Sign-in is required to initiate payment.' };
  }

  try {
    const idToken = await currentUser.getIdToken();
    const res = await fetch('/api/payments/razorpay/create-order', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(params),
    });
    const data = (await res.json().catch(() => ({}))) as RazorpayOrderResult;
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        code: data.code ?? `HTTP_${res.status}`,
        error: data.error ?? `Unable to create Razorpay order (HTTP ${res.status}).`,
      };
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: err instanceof Error ? err.message : 'Network error creating Razorpay order.',
    };
  }
}

export async function verifyRazorpayPayment(params: {
  audienceId: string;
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}): Promise<RazorpayVerifyResult> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return { ok: false, code: 'UNAUTHENTICATED', error: 'Sign-in is required to verify payment.' };
  }

  try {
    const idToken = await currentUser.getIdToken();
    const res = await fetch('/api/payments/razorpay/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(params),
    });
    const data = (await res.json().catch(() => ({}))) as RazorpayVerifyResult;
    if (!res.ok || !data.ok || !data.verified) {
      return {
        ok: false,
        code: data.code ?? `HTTP_${res.status}`,
        error: data.error ?? 'Payment verification failed.',
      };
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: err instanceof Error ? err.message : 'Network error verifying payment.',
    };
  }
}

/**
 * Full Razorpay checkout flow: creates an authenticated server order, opens Razorpay
 * modal, verifies HMAC-SHA256 signature on the server, and returns the verified receipt.
 */
export async function launchRazorpayCheckout(params: {
  audience: CustomAudienceRecord;
  learnerName: string;
  learnerEmail: string;
  learnerPhone?: string;
}): Promise<{
  razorpayOrderId: string;
  razorpayPaymentId: string;
  verificationSignature: string;
}> {
  const orderRes = await createRazorpayOrder({
    audienceId: params.audience.id,
    audienceName: params.audience.name,
    amount: params.audience.paymentAmount,
    currency: params.audience.paymentCurrency,
    paymentMode: params.audience.paymentMode,
  });

  if (!orderRes.ok || !orderRes.orderId || !orderRes.keyId || !orderRes.amountSubunits) {
    throw new Error(
      orderRes.error ||
        'Razorpay payment gateway is not configured yet. Please contact RAC Forge administration.',
    );
  }

  await loadRazorpayCheckoutScript();
  const RazorpayCtor = (window as unknown as RazorpayWindow).Razorpay;
  if (!RazorpayCtor) {
    throw new Error('Razorpay Checkout could not be initialized.');
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const purpose =
      params.audience.paymentMode === 'before_course'
        ? `Course Access — ${params.audience.name}`
        : `Certificate Download — ${params.audience.certificateTitle}`;

    const instance = new RazorpayCtor({
      key: orderRes.keyId,
      amount: orderRes.amountSubunits,
      currency: orderRes.currency ?? params.audience.paymentCurrency,
      name: 'RAC Forge Private Limited',
      description: purpose.slice(0, 250),
      order_id: orderRes.orderId,
      prefill: {
        name: params.learnerName,
        email: params.learnerEmail,
        contact: params.learnerPhone ?? '',
      },
      theme: {
        color: '#0D2C45',
      },
      modal: {
        ondismiss: () => {
          if (!settled) {
            settled = true;
            reject(new Error('Payment checkout was cancelled before completion.'));
          }
        },
      },
      handler: (response: {
        razorpay_order_id?: string;
        razorpay_payment_id?: string;
        razorpay_signature?: string;
      }) => {
        if (settled) return;
        const orderId = String(response.razorpay_order_id ?? '').trim();
        const paymentId = String(response.razorpay_payment_id ?? '').trim();
        const signature = String(response.razorpay_signature ?? '').trim();

        if (!orderId || !paymentId || !signature) {
          settled = true;
          reject(new Error('Incomplete payment response received from Razorpay.'));
          return;
        }

        void verifyRazorpayPayment({
          audienceId: params.audience.id,
          razorpay_order_id: orderId,
          razorpay_payment_id: paymentId,
          razorpay_signature: signature,
        })
          .then((verifyRes) => {
            if (settled) return;
            settled = true;
            if (!verifyRes.ok || !verifyRes.verified || !verifyRes.verificationSignature) {
              reject(new Error(verifyRes.error || 'Server payment signature verification failed.'));
              return;
            }
            resolve({
              razorpayOrderId: orderId,
              razorpayPaymentId: paymentId,
              verificationSignature: verifyRes.verificationSignature,
            });
          })
          .catch((err) => {
            if (settled) return;
            settled = true;
            reject(err instanceof Error ? err : new Error('Payment verification error.'));
          });
      },
    });

    instance.open();
  });
}
