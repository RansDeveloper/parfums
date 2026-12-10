import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { STARTER_PRODUCTS } from './src/data/starterProducts.ts';
import {
  COURIER_OPTIONS,
  isAdminEmail,
  LIMITS,
  sanitizeText,
  type OrderStatus,
  type PaymentStatus,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(
  fs.readFileSync(firebaseConfigPath, 'utf-8'),
) as FirebaseAppletConfig;

const firebaseAdminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const firebaseAdminAuth = getAdminAuth(firebaseAdminApp);

interface VerifiedAuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  isAdmin: boolean;
  idToken: string;
}

interface AuthenticatedRequest extends Request {
  authUser?: VerifiedAuthUser;
}

interface MidtransNotificationRecord {
  orderId: string;
  transactionId: string;
  paymentType: string;
  transactionStatus: string;
  fraudStatus: string;
  grossAmount: string;
  settlementTime: string;
  receivedAt: number;
}

const verifiedNotifications = new Map<string, MidtransNotificationRecord>();

function cleanEnv(value?: string): string {
  return (value ?? '')
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .trim();
}

function buildMidtransUrls(isProduction: boolean) {
  const snapBaseUrl = isProduction
    ? 'https://app.midtrans.com'
    : 'https://app.sandbox.midtrans.com';
  const apiBaseUrl = isProduction
    ? 'https://api.midtrans.com'
    : 'https://api.sandbox.midtrans.com';
  return {
    snapBaseUrl,
    apiBaseUrl,
    snapJsUrl: `${snapBaseUrl}/snap/snap.js`,
  };
}

function getMidtransSettings(overrideProduction?: boolean) {
  const serverKey = cleanEnv(process.env.MIDTRANS_SERVER_KEY);
  const clientKey = cleanEnv(process.env.MIDTRANS_CLIENT_KEY);
  const rawProd = cleanEnv(process.env.MIDTRANS_IS_PRODUCTION).toLowerCase();

  const hasSandboxPrefix =
    serverKey.startsWith('SB-') || clientKey.startsWith('SB-');
  const hasProdPrefix =
    serverKey.startsWith('Mid-') &&
    clientKey.startsWith('Mid-') &&
    !hasSandboxPrefix;

  const isEnvExplicit =
    hasSandboxPrefix || rawProd === 'true' || rawProd === 'false';

  let isProduction: boolean;
  if (typeof overrideProduction === 'boolean') {
    isProduction = overrideProduction;
  } else if (hasSandboxPrefix) {
    isProduction = false;
  } else if (rawProd === 'true') {
    isProduction = true;
  } else if (rawProd === 'false') {
    isProduction = false;
  } else {
    isProduction = hasProdPrefix;
  }

  return {
    configured: Boolean(serverKey && clientKey),
    serverKey,
    clientKey,
    isProduction,
    isEnvExplicit,
    ...buildMidtransUrls(isProduction),
  };
}

function isValidFirestoreId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 128 &&
    /^[a-zA-Z0-9_-]+$/.test(value)
  );
}

function isValidMidtransOrderId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 50 &&
    /^[a-zA-Z0-9_-]+$/.test(value)
  );
}

function parseFirestoreValue(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return undefined;
  const v = raw as Record<string, unknown>;
  if ('stringValue' in v) return String(v.stringValue ?? '');
  if ('integerValue' in v) return Number(v.integerValue ?? 0);
  if ('doubleValue' in v) return Number(v.doubleValue ?? 0);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('timestampValue' in v) return String(v.timestampValue ?? '');
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) {
    const arr = (v.arrayValue as { values?: unknown[] } | undefined)?.values ?? [];
    return arr.map(parseFirestoreValue);
  }
  if ('mapValue' in v) {
    const fields =
      (v.mapValue as { fields?: Record<string, unknown> } | undefined)?.fields ?? {};
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(fields)) {
      out[k] = parseFirestoreValue(val);
    }
    return out;
  }
  return undefined;
}

function parseFirestoreDoc(docJson: { fields?: Record<string, unknown> }): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const fields = docJson.fields ?? {};
  for (const [key, value] of Object.entries(fields)) {
    result[key] = parseFirestoreValue(value);
  }
  return result;
}

async function fetchFirestoreDocument(
  collectionPath: string,
  docId: string,
  idToken?: string,
): Promise<Record<string, unknown> | null> {
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId,
  )}/databases/${encodeURIComponent(databaseId)}/documents/${collectionPath}/${encodeURIComponent(
    docId,
  )}`;

  const headers: Record<string, string> = {};
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }

  const response = await fetch(url, { headers });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    const err = new Error(`Firestore read failed (${response.status}): ${errorText}`);
    (err as Error & { status?: number }).status = response.status;
    throw err;
  }

  const json = (await response.json()) as { fields?: Record<string, unknown> };
  return parseFirestoreDoc(json);
}

function mapMidtransStatus(
  transactionStatus: string,
  fraudStatus: string,
): { paymentStatus: PaymentStatus; mappedOrderStatus: OrderStatus } {
  const tx = transactionStatus.toLowerCase();
  const fraud = fraudStatus.toLowerCase();

  if (tx === 'capture') {
    if (fraud === 'accept' || fraud === '') {
      return { paymentStatus: 'paid', mappedOrderStatus: 'Diproses' };
    }
    if (fraud === 'challenge') {
      return { paymentStatus: 'pending', mappedOrderStatus: 'Menunggu pembayaran' };
    }
    return { paymentStatus: 'failed', mappedOrderStatus: 'Dibatalkan' };
  }

  if (tx === 'settlement') {
    return { paymentStatus: 'paid', mappedOrderStatus: 'Diproses' };
  }
  if (tx === 'pending') {
    return { paymentStatus: 'pending', mappedOrderStatus: 'Menunggu pembayaran' };
  }
  if (tx === 'deny') {
    return { paymentStatus: 'failed', mappedOrderStatus: 'Dibatalkan' };
  }
  if (tx === 'expire') {
    return { paymentStatus: 'expired', mappedOrderStatus: 'Dibatalkan' };
  }
  if (tx === 'cancel') {
    return { paymentStatus: 'cancelled', mappedOrderStatus: 'Dibatalkan' };
  }
  if (tx === 'refund' || tx === 'partial_refund') {
    return { paymentStatus: 'refunded', mappedOrderStatus: 'Dibatalkan' };
  }

  return { paymentStatus: 'pending', mappedOrderStatus: 'Menunggu pembayaran' };
}

async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Autentikasi Firebase diperlukan.' });
    return;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Token Firebase tidak valid.' });
    return;
  }

  try {
    const decoded = await firebaseAdminAuth.verifyIdToken(idToken);
    if (!decoded.email || !decoded.email_verified) {
      res.status(403).json({ error: 'Email akun Firebase belum terverifikasi.' });
      return;
    }

    req.authUser = {
      uid: decoded.uid,
      email: decoded.email,
      emailVerified: Boolean(decoded.email_verified),
      isAdmin: isAdminEmail(decoded.email),
      idToken,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Sesi Firebase tidak valid atau sudah kedaluwarsa.' });
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/midtrans/config', (_req: Request, res: Response) => {
    const settings = getMidtransSettings();
    res.json({
      configured: settings.configured,
      clientKey: settings.configured ? settings.clientKey : '',
      isProduction: settings.isProduction,
      snapJsUrl: settings.snapJsUrl,
    });
  });

  app.post(
    '/api/midtrans/create-transaction',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const authUser = req.authUser;
      if (!authUser) {
        res.status(401).json({ error: 'Autentikasi diperlukan.' });
        return;
      }

      const settings = getMidtransSettings();
      if (!settings.configured) {
        res.status(503).json({
          error:
            'Gateway Midtrans belum dikonfigurasi. Tambahkan MIDTRANS_SERVER_KEY dan MIDTRANS_CLIENT_KEY di Secrets / .env.',
        });
        return;
      }

      const { orderId } = (req.body ?? {}) as { orderId?: unknown };
      if (!isValidFirestoreId(orderId)) {
        res.status(400).json({ error: 'ID pesanan tidak valid.' });
        return;
      }

      try {
        const order = await fetchFirestoreDocument('orders', orderId, authUser.idToken);
        if (!order) {
          res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
          return;
        }

        if (order.customerUid !== authUser.uid && !authUser.isAdmin) {
          res.status(403).json({ error: 'Anda tidak memiliki akses ke pesanan ini.' });
          return;
        }

        const rawItems = Array.isArray(order.items) ? order.items : [];
        if (rawItems.length === 0 || rawItems.length > LIMITS.MAX_ORDER_ITEMS) {
          res.status(400).json({ error: 'Daftar item pesanan tidak valid.' });
          return;
        }

        const verifiedItemDetails: Array<{
          id: string;
          name: string;
          price: number;
          quantity: number;
        }> = [];
        let computedSubtotal = 0;

        for (const rawItem of rawItems) {
          if (!rawItem || typeof rawItem !== 'object') {
            res.status(400).json({ error: 'Format item pesanan tidak valid.' });
            return;
          }
          const item = rawItem as Record<string, unknown>;
          const productId = item.productId;
          const quantity = Math.floor(Number(item.quantity));

          if (!isValidFirestoreId(productId) || !Number.isFinite(quantity) || quantity < 1 || quantity > 100) {
            res.status(400).json({ error: 'Produk atau kuantitas pesanan tidak valid.' });
            return;
          }

          let productDoc = await fetchFirestoreDocument('products', productId);
          if (!productDoc) {
            const starter = STARTER_PRODUCTS.find((p) => p.id === productId);
            if (starter) {
              productDoc = {
                name: starter.name,
                price: starter.price,
              };
            }
          }

          if (!productDoc) {
            res.status(400).json({ error: `Produk ${productId} tidak ditemukan di katalog.` });
            return;
          }

          const unitPrice = Math.round(Number(productDoc.price));
          if (!Number.isFinite(unitPrice) || unitPrice < 0) {
            res.status(400).json({ error: `Harga produk ${productId} tidak valid.` });
            return;
          }

          const itemName = sanitizeText(String(productDoc.name || item.name || 'Parfum'), 50);
          computedSubtotal += unitPrice * quantity;
          verifiedItemDetails.push({
            id: productId.slice(0, 50),
            name: itemName,
            price: unitPrice,
            quantity,
          });
        }

        const courierText = String(order.courier ?? '');
        const matchedCourier = COURIER_OPTIONS.find((opt) =>
          courierText.toLowerCase().startsWith(opt.label.toLowerCase()),
        );
        if (!matchedCourier) {
          res.status(400).json({ error: 'Kurir pengiriman tidak dikenali.' });
          return;
        }

        const shippingCost = Math.round(matchedCourier.cost);
        const grossAmount = computedSubtotal + shippingCost;
        const storedTotal = Math.round(Number(order.total ?? 0));

        if (storedTotal !== grossAmount) {
          res.status(400).json({
            error: 'Total pesanan tidak sesuai dengan harga katalog terbaru.',
          });
          return;
        }

        verifiedItemDetails.push({
          id: `ship-${matchedCourier.id}`,
          name: sanitizeText(`Ongkir ${matchedCourier.label}`, 50),
          price: shippingCost,
          quantity: 1,
        });

        const baseId = orderId.slice(0, 32);
        const midtransOrderId = `${baseId}-${Date.now().toString(36)}`.slice(0, 50);

        const customerName = sanitizeText(
          String(order.customerName || authUser.email.split('@')[0] || 'Pelanggan'),
          100,
        );
        const customerAddress = sanitizeText(
          String(order.address || '').replace(/\r?\n+/g, ', '),
          200,
        );
        const customerPhone = sanitizeText(String(order.phone || ''), 20);

        const appBaseUrl =
          (process.env.APP_URL ?? '').trim() ||
          `${req.protocol}://${req.get('host') ?? 'localhost:3000'}`;

        const snapPayload = {
          transaction_details: {
            order_id: midtransOrderId,
            gross_amount: grossAmount,
          },
          item_details: verifiedItemDetails,
          customer_details: {
            first_name: customerName,
            email: authUser.email,
            phone: customerPhone,
            shipping_address: {
              first_name: customerName,
              phone: customerPhone,
              address: customerAddress,
              country_code: 'IDN',
            },
          },
          callbacks: {
            finish: appBaseUrl,
          },
        };

        const basicAuth = Buffer.from(`${settings.serverKey}:`).toString('base64');
        const requestSnap = async (snapBaseUrl: string) => {
          const response = await fetch(`${snapBaseUrl}/snap/v1/transactions`, {
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              Authorization: `Basic ${basicAuth}`,
            },
            body: JSON.stringify(snapPayload),
          });
          const data = (await response.json().catch(() => ({}))) as {
            token?: string;
            redirect_url?: string;
            error_messages?: string[];
          };
          return { response, data };
        };

        let activeProduction = settings.isProduction;
        let activeUrls = buildMidtransUrls(activeProduction);
        let { response: midtransRes, data: midtransData } = await requestSnap(
          activeUrls.snapBaseUrl,
        );

        if (midtransRes.status === 401 && !settings.isEnvExplicit) {
          const altProduction = !activeProduction;
          const altUrls = buildMidtransUrls(altProduction);
          const altAttempt = await requestSnap(altUrls.snapBaseUrl);
          if (altAttempt.response.ok && altAttempt.data.token) {
            activeProduction = altProduction;
            activeUrls = altUrls;
            midtransRes = altAttempt.response;
            midtransData = altAttempt.data;
          }
        }

        if (!midtransRes.ok || !midtransData.token) {
          const baseReason =
            midtransData.error_messages?.join('; ') ||
            `Midtrans Snap gagal membuat transaksi (HTTP ${midtransRes.status}).`;
          const envHint =
            midtransRes.status === 401 &&
            !activeProduction &&
            !settings.serverKey.startsWith('SB-')
              ? ' Pastikan kunci Sandbox berawalan SB-Mid- atau setel MIDTRANS_IS_PRODUCTION=true untuk kunci Production.'
              : '';
          res.status(502).json({ error: `${baseReason}${envHint}` });
          return;
        }

        const redirectUrl = String(midtransData.redirect_url ?? '');
        const safeRedirectUrl =
          redirectUrl.startsWith('https://app.sandbox.midtrans.com/') ||
          redirectUrl.startsWith('https://app.midtrans.com/')
            ? redirectUrl
            : '';

        res.json({
          token: midtransData.token,
          redirectUrl: safeRedirectUrl,
          midtransOrderId,
          grossAmount,
          isProduction: activeProduction,
          snapJsUrl: activeUrls.snapJsUrl,
        });
      } catch (error) {
        const status =
          typeof error === 'object' && error !== null && 'status' in error
            ? Number((error as { status?: number }).status)
            : 500;
        const message =
          error instanceof Error ? error.message : 'Gagal membuat transaksi Midtrans.';
        res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
      }
    },
  );

  app.post(
    '/api/midtrans/verify-status',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const authUser = req.authUser;
      if (!authUser) {
        res.status(401).json({ error: 'Autentikasi diperlukan.' });
        return;
      }

      const settings = getMidtransSettings();
      if (!settings.configured) {
        res.status(503).json({
          error:
            'Gateway Midtrans belum dikonfigurasi. Tambahkan MIDTRANS_SERVER_KEY dan MIDTRANS_CLIENT_KEY di Secrets / .env.',
        });
        return;
      }

      const { orderId, midtransOrderId } = (req.body ?? {}) as {
        orderId?: unknown;
        midtransOrderId?: unknown;
      };

      if (!isValidFirestoreId(orderId)) {
        res.status(400).json({ error: 'ID pesanan tidak valid.' });
        return;
      }

      try {
        const order = await fetchFirestoreDocument('orders', orderId, authUser.idToken);
        if (!order) {
          res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
          return;
        }

        if (order.customerUid !== authUser.uid && !authUser.isAdmin) {
          res.status(403).json({ error: 'Anda tidak memiliki akses ke pesanan ini.' });
          return;
        }

        const storedMidtransId =
          typeof order.midtransOrderId === 'string' ? order.midtransOrderId : '';
        const lookupOrderId = isValidMidtransOrderId(midtransOrderId)
          ? midtransOrderId
          : isValidMidtransOrderId(storedMidtransId)
            ? storedMidtransId
            : orderId;

        if (storedMidtransId && lookupOrderId !== storedMidtransId && !authUser.isAdmin) {
          res.status(403).json({ error: 'ID transaksi Midtrans tidak cocok dengan pesanan.' });
          return;
        }

        const basicAuth = Buffer.from(`${settings.serverKey}:`).toString('base64');
        const checkMidtransStatus = async (apiBaseUrl: string) => {
          const response = await fetch(
            `${apiBaseUrl}/v2/${encodeURIComponent(lookupOrderId)}/status`,
            {
              method: 'GET',
              headers: {
                Accept: 'application/json',
                Authorization: `Basic ${basicAuth}`,
              },
            },
          );
          const json = (await response.json().catch(() => ({}))) as {
            status_code?: string;
            status_message?: string;
            transaction_id?: string;
            order_id?: string;
            payment_type?: string;
            transaction_status?: string;
            fraud_status?: string;
            gross_amount?: string;
            settlement_time?: string;
          };
          return { response, json };
        };

        let { response: statusRes, json: statusJson } = await checkMidtransStatus(
          settings.apiBaseUrl,
        );

        if (statusRes.status === 401 && !settings.isEnvExplicit) {
          const altUrls = buildMidtransUrls(!settings.isProduction);
          const altAttempt = await checkMidtransStatus(altUrls.apiBaseUrl);
          if (altAttempt.response.status !== 401) {
            statusRes = altAttempt.response;
            statusJson = altAttempt.json;
          }
        }

        if (!statusRes.ok || statusJson.status_code === '404') {
          const cached = verifiedNotifications.get(lookupOrderId);
          if (cached) {
            const mapped = mapMidtransStatus(cached.transactionStatus, cached.fraudStatus);
            res.json({
              midtransOrderId: cached.orderId,
              transactionId: cached.transactionId,
              paymentType: cached.paymentType,
              transactionStatus: cached.transactionStatus,
              fraudStatus: cached.fraudStatus,
              grossAmount: cached.grossAmount,
              settlementTime: cached.settlementTime,
              ...mapped,
            });
            return;
          }

          res.json({
            midtransOrderId: lookupOrderId,
            transactionId: '',
            paymentType: '',
            transactionStatus: 'unpaid',
            fraudStatus: '',
            grossAmount: String(order.total ?? '0'),
            settlementTime: '',
            paymentStatus: 'unpaid' as PaymentStatus,
            mappedOrderStatus: 'Menunggu pembayaran' as OrderStatus,
          });
          return;
        }

        const txStatus = String(statusJson.transaction_status ?? 'pending');
        const fraudStatus = String(statusJson.fraud_status ?? '');
        const mapped = mapMidtransStatus(txStatus, fraudStatus);

        res.json({
          midtransOrderId: String(statusJson.order_id ?? lookupOrderId),
          transactionId: String(statusJson.transaction_id ?? ''),
          paymentType: String(statusJson.payment_type ?? ''),
          transactionStatus: txStatus,
          fraudStatus,
          grossAmount: String(statusJson.gross_amount ?? order.total ?? '0'),
          settlementTime: String(statusJson.settlement_time ?? ''),
          ...mapped,
        });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Gagal memeriksa status Midtrans.';
        res.status(500).json({ error: message });
      }
    },
  );

  app.post('/api/midtrans/notification', (req: Request, res: Response) => {
    const settings = getMidtransSettings();
    if (!settings.serverKey) {
      res.status(503).json({ error: 'MIDTRANS_SERVER_KEY belum dikonfigurasi.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const orderId = typeof body.order_id === 'string' ? body.order_id : '';
    const statusCode = typeof body.status_code === 'string' ? body.status_code : '';
    const grossAmount = typeof body.gross_amount === 'string' ? body.gross_amount : '';
    const signatureKey = typeof body.signature_key === 'string' ? body.signature_key : '';

    if (!orderId || !statusCode || !grossAmount || !signatureKey) {
      res.status(400).json({ error: 'Payload notifikasi Midtrans tidak lengkap.' });
      return;
    }

    const expectedHash = crypto
      .createHash('sha512')
      .update(`${orderId}${statusCode}${grossAmount}${settings.serverKey}`)
      .digest('hex');

    const incomingBuf = Buffer.from(signatureKey.toLowerCase(), 'utf-8');
    const expectedBuf = Buffer.from(expectedHash.toLowerCase(), 'utf-8');

    if (
      incomingBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(incomingBuf, expectedBuf)
    ) {
      res.status(401).json({ error: 'Signature notifikasi Midtrans tidak valid.' });
      return;
    }

    if (verifiedNotifications.size >= 500) {
      const oldestKey = verifiedNotifications.keys().next().value;
      if (oldestKey) verifiedNotifications.delete(oldestKey);
    }

    verifiedNotifications.set(orderId, {
      orderId,
      transactionId: sanitizeText(String(body.transaction_id ?? ''), 100),
      paymentType: sanitizeText(String(body.payment_type ?? ''), 64),
      transactionStatus: sanitizeText(String(body.transaction_status ?? ''), 40),
      fraudStatus: sanitizeText(String(body.fraud_status ?? ''), 40),
      grossAmount: sanitizeText(grossAmount, 40),
      settlementTime: sanitizeText(String(body.settlement_time ?? ''), 64),
      receivedAt: Date.now(),
    });

    res.status(200).json({ received: true });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`High Parfums server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
