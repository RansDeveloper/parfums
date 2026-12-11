import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  MessageCircle,
  Minus,
  Plus,
  RefreshCw,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { db } from '../firebase';
import {
  ADMIN_WHATSAPP_NUMBER,
  buildDanaWhatsAppMessage,
  buildDanaWhatsAppUrl,
  COURIER_OPTIONS,
  DANA_PAYMENT_METHOD,
  formatPaymentStatusLabel,
  formatRupiah,
  getProductStock,
  LIMITS,
  MIDTRANS_PAYMENT_METHOD,
  PAYMENT_METHODS,
  sanitizeText,
  type Order,
  type OrderItem,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
  type Product,
} from '../types';
import {
  createMidtransTransaction,
  fetchMidtransConfig,
  isAllowedMidtransRedirectUrl,
  openMidtransSnap,
  verifyMidtransStatus,
  type MidtransConfigResponse,
  type MidtransVerifyResponse,
} from '../utils/midtrans';
import {
  MidtransPaymentModal,
  type SandboxPaymentResult,
} from './MidtransPaymentModal';

export interface CartEntry {
  product: Product;
  quantity: number;
}

interface CartCheckoutDrawerProps {
  open: boolean;
  items: CartEntry[];
  stockMap: Record<string, number>;
  onClose: () => void;
  onUpdateQty: (productId: string, delta: number) => void;
  onRemoveItem: (productId: string) => void;
  onOrderSuccess: (orderId: string, orderedItems: OrderItem[]) => void;
  onShowToast: (message: string) => void;
}

interface ConfirmedReceiptState {
  orderId: string;
  total: number;
  courier: string;
  payment: PaymentMethod;
  email: string;
  customerName: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  midtransOrderId?: string;
  midtransSnapToken?: string;
  midtransRedirectUrl?: string;
  midtransSnapJsUrl?: string;
  midtransIsProduction?: boolean;
  midtransPaymentType?: string;
  midtransTransactionId?: string;
  gatewayError?: string;
  danaMessage?: string;
  danaWhatsappUrl?: string;
}

export function CartCheckoutDrawer({
  open,
  items,
  stockMap,
  onClose,
  onUpdateQty,
  onRemoveItem,
  onOrderSuccess,
  onShowToast,
}: CartCheckoutDrawerProps) {
  const { user, profile, loginWithGoogle, updateShippingProfile } = useAuth();
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [courierId, setCourierId] = useState<string>(COURIER_OPTIONS[0].id);
  const [payment, setPayment] = useState<PaymentMethod>(PAYMENT_METHODS[0]);
  const [saveAddressAsDefault, setSaveAddressAsDefault] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [syncingPayment, setSyncingPayment] = useState(false);
  const [copiedDanaText, setCopiedDanaText] = useState(false);
  const [midtransConfig, setMidtransConfig] = useState<MidtransConfigResponse | null>(null);
  const [confirmedReceipt, setConfirmedReceipt] = useState<ConfirmedReceiptState | null>(null);
  const [sandboxModalOrder, setSandboxModalOrder] = useState<{
    orderId: string;
    midtransOrderId: string;
    total: number;
    email: string;
    customerName: string;
    notice?: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setCustomerName((prev) => prev || profile?.displayName || user?.displayName || '');
    setPhone((prev) => prev || profile?.phone || '');
    setAddress((prev) => prev || profile?.defaultAddress || '');

    let active = true;
    void fetchMidtransConfig()
      .then((cfg) => {
        if (active) setMidtransConfig(cfg);
      })
      .catch(() => {
        if (active) {
          setMidtransConfig({
            configured: false,
            clientKey: '',
            isProduction: false,
            snapJsUrl: 'https://app.sandbox.midtrans.com/snap/snap.js',
          });
        }
      });

    return () => {
      active = false;
    };
  }, [open, profile, user]);

  if (!open) return null;

  const selectedCourier =
    COURIER_OPTIONS.find((c) => c.id === courierId) ?? COURIER_OPTIONS[0];
  const subtotal = items.reduce(
    (sum, entry) => sum + Number(entry.product.price) * entry.quantity,
    0,
  );
  const shipping = items.length > 0 ? selectedCourier.cost : 0;
  const total = subtotal + shipping;
  const isMidtransSelected = payment === MIDTRANS_PAYMENT_METHOD;

  const hasStockIssue = items.some((entry) => {
    const available = getProductStock(entry.product, stockMap);
    return available <= 0 || entry.quantity > available;
  });

  const updateOrderDocSafe = async (
    orderId: string,
    payload: Record<string, unknown>,
  ): Promise<void> => {
    try {
      await updateDoc(doc(db, 'orders', orderId), payload);
    } catch (error) {
      console.error(`Gagal memperbarui pesanan orders/${orderId}:`, error);
    }
  };

  const syncVerifiedStatusToOrder = async (
    orderId: string,
    idToken: string,
    midtransOrderId?: string,
  ) => {
    const verified = await verifyMidtransStatus(idToken, orderId, midtransOrderId);
    await updateOrderDocSafe(orderId, {
      status: verified.mappedOrderStatus,
      paymentStatus: verified.paymentStatus,
      midtransOrderId: sanitizeText(verified.midtransOrderId, LIMITS.MAX_MIDTRANS_ID_LENGTH),
      midtransTransactionId: sanitizeText(
        verified.transactionId,
        LIMITS.MAX_MIDTRANS_ID_LENGTH,
      ),
      midtransPaymentType: sanitizeText(
        verified.paymentType,
        LIMITS.MAX_PAYMENT_TYPE_LENGTH,
      ),
      paidAt: sanitizeText(
        verified.settlementTime || (verified.paymentStatus === 'paid' ? new Date().toISOString() : ''),
        LIMITS.MAX_PAID_AT_LENGTH,
      ),
      updatedAt: serverTimestamp(),
    });

    setConfirmedReceipt((prev) =>
      prev && prev.orderId === orderId
        ? {
            ...prev,
            status: verified.mappedOrderStatus,
            paymentStatus: verified.paymentStatus,
            midtransOrderId: verified.midtransOrderId,
            midtransTransactionId: verified.transactionId,
            midtransPaymentType: verified.paymentType,
            gatewayError: undefined,
          }
        : prev,
    );

    return verified;
  };

  const launchSnapPayment = async (
    orderId: string,
    snapToken: string,
    midtransOrderId: string,
    cfg: MidtransConfigResponse,
    meta: { total: number; email: string; customerName: string },
  ) => {
    if (!user) return;
    const outcome = await openMidtransSnap(snapToken, cfg);
    const idToken = await user.getIdToken();

    let verified: MidtransVerifyResponse | null = null;
    try {
      verified = await syncVerifiedStatusToOrder(orderId, idToken, midtransOrderId);
    } catch (err) {
      console.warn('Verifikasi status Midtrans gagal:', err);
    }

    if (outcome.outcome === 'success' || verified?.paymentStatus === 'paid') {
      onShowToast('Pembayaran Midtrans berhasil dan terverifikasi.');
      return;
    }

    if (outcome.outcome === 'pending' || verified?.paymentStatus === 'pending') {
      onShowToast('Menunggu penyelesaian pembayaran di Midtrans.');
      return;
    }

    if (outcome.outcome === 'error' || verified?.paymentStatus === 'failed') {
      const reason = outcome.result?.status_message || 'Kendala dari jendela Snap Midtrans';
      setSandboxModalOrder({
        orderId,
        midtransOrderId,
        total: meta.total,
        email: meta.email,
        customerName: meta.customerName,
        notice: `Popup pembayaran dialihkan karena Midtrans Snap mengembalikan kendala (${reason}). Pilih metode di bawah untuk menyelesaikan pembayaran.`,
      });
      return;
    }

    onShowToast('Jendela pembayaran ditutup. Anda dapat melanjutkan bayar kapan saja.');
  };

  const handleSandboxModalComplete = async (result: SandboxPaymentResult) => {
    const activeOrder = sandboxModalOrder;
    setSandboxModalOrder(null);
    if (!activeOrder) return;

    if (result.outcome === 'close') {
      onShowToast('Jendela pembayaran ditutup. Anda dapat melanjutkan bayar kapan saja.');
      return;
    }

    const isPaid = result.outcome === 'success';
    const nextStatus: OrderStatus = isPaid ? 'Diproses' : 'Menunggu pembayaran';
    const nextPaymentStatus: PaymentStatus = isPaid ? 'paid' : 'pending';
    const paymentType = sanitizeText(result.paymentType || '', LIMITS.MAX_PAYMENT_TYPE_LENGTH);
    const txId = sanitizeText(result.transactionId || '', LIMITS.MAX_MIDTRANS_ID_LENGTH);
    const paidAt = sanitizeText(
      isPaid ? result.settlementTime || new Date().toISOString() : '',
      LIMITS.MAX_PAID_AT_LENGTH,
    );

    await updateOrderDocSafe(activeOrder.orderId, {
      status: nextStatus,
      paymentStatus: nextPaymentStatus,
      midtransOrderId: sanitizeText(activeOrder.midtransOrderId, LIMITS.MAX_MIDTRANS_ID_LENGTH),
      midtransTransactionId: txId,
      midtransPaymentType: paymentType,
      paidAt,
      updatedAt: serverTimestamp(),
    });

    setConfirmedReceipt((prev) =>
      prev && prev.orderId === activeOrder.orderId
        ? {
            ...prev,
            status: nextStatus,
            paymentStatus: nextPaymentStatus,
            midtransOrderId: activeOrder.midtransOrderId,
            midtransTransactionId: txId || undefined,
            midtransPaymentType: paymentType || undefined,
            gatewayError: undefined,
          }
        : prev,
    );

    if (isPaid) {
      onShowToast('Pembayaran berhasil dan terverifikasi.');
    } else {
      onShowToast('Menunggu penyelesaian pembayaran. Anda dapat melanjutkan kapan saja.');
    }
  };

  const handlePlaceOrder = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user || !user.email) {
      onShowToast('Masuk dengan akun Google terlebih dahulu untuk memesan.');
      await loginWithGoogle();
      return;
    }
    if (!user.emailVerified) {
      onShowToast('Email akun Firebase Anda belum terverifikasi.');
      return;
    }

    const cleanName = sanitizeText(customerName, LIMITS.MAX_NAME_LENGTH);
    const cleanPhone = sanitizeText(phone, LIMITS.MAX_PHONE_LENGTH);
    const cleanAddress = sanitizeText(address, LIMITS.MAX_ADDRESS_LENGTH);

    if (cleanName.length < 1 || cleanPhone.length < 6 || cleanAddress.length < 5) {
      onShowToast('Lengkapi nama penerima, nomor WhatsApp (min. 6 digit), dan alamat lengkap.');
      return;
    }

    if (items.length === 0) {
      onShowToast('Keranjang belanja masih kosong.');
      return;
    }

    const outOfStockItem = items.find((entry) => getProductStock(entry.product, stockMap) <= 0);
    if (outOfStockItem) {
      onShowToast(
        `Stok "${outOfStockItem.product.name}" sedang habis (0). Hapus dari keranjang untuk melanjutkan.`,
      );
      return;
    }

    const overStockItem = items.find(
      (entry) => entry.quantity > getProductStock(entry.product, stockMap),
    );
    if (overStockItem) {
      const avail = getProductStock(overStockItem.product, stockMap);
      onShowToast(`Stok "${overStockItem.product.name}" tersisa ${avail} botol.`);
      return;
    }

    const boundedItems: OrderItem[] = items.slice(0, LIMITS.MAX_ORDER_ITEMS).map((entry) => ({
      productId: entry.product.id,
      name: sanitizeText(entry.product.name, LIMITS.MAX_NAME_LENGTH),
      price: Number(entry.product.price),
      quantity: Math.max(1, Math.min(100, Math.floor(entry.quantity))),
    }));

    const courierLabel = sanitizeText(
      `${selectedCourier.label} — ${formatRupiah(selectedCourier.cost)}`,
      LIMITS.MAX_COURIER_LENGTH,
    );

    const initialStatus: OrderStatus = isMidtransSelected
      ? 'Menunggu pembayaran'
      : 'Menunggu konfirmasi';

    const orderPayload: Omit<Order, 'id'> = {
      customerUid: user.uid,
      customerEmail: user.email,
      customerName: cleanName,
      phone: cleanPhone,
      address: cleanAddress,
      courier: courierLabel,
      payment,
      items: boundedItems,
      subtotal,
      shipping,
      total,
      status: initialStatus,
      paymentStatus: 'unpaid',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    setSubmitting(true);
    try {
      let docId = '';
      try {
        const docRef = await addDoc(collection(db, 'orders'), orderPayload);
        docId = docRef.id;
      } catch (error) {
        console.error('Gagal membuat pesanan:', error);
        onShowToast('Gagal mencatat pesanan ke Firestore. Periksa koneksi dan coba lagi.');
        return;
      }

      if (saveAddressAsDefault) {
        await updateShippingProfile({
          displayName: cleanName,
          phone: cleanPhone,
          defaultAddress: cleanAddress,
        }).catch(() => {
          // Shipping default save is best-effort after order succeeds
        });
      }

      const danaInput = {
        orderId: docId,
        customerName: cleanName,
        customerEmail: user.email,
        phone: cleanPhone,
        address: cleanAddress,
        courier: courierLabel,
        items: boundedItems,
        subtotal,
        shipping,
        total,
      };
      const isDana = payment === DANA_PAYMENT_METHOD;

      const baseReceipt: ConfirmedReceiptState = {
        orderId: docId,
        total,
        courier: courierLabel,
        payment,
        email: user.email,
        customerName: cleanName,
        status: initialStatus,
        paymentStatus: 'unpaid',
        danaMessage: isDana ? buildDanaWhatsAppMessage(danaInput) : undefined,
        danaWhatsappUrl: isDana ? buildDanaWhatsAppUrl(danaInput) : undefined,
      };

      setConfirmedReceipt(baseReceipt);
      onOrderSuccess(docId, boundedItems);

      if (!isMidtransSelected) {
        onShowToast(
          `Pesanan DANA tercatat. Klik tombol WhatsApp untuk kirim pesanan ke admin (${ADMIN_WHATSAPP_NUMBER}).`,
        );
        return;
      }

      try {
        const cfg = midtransConfig ?? (await fetchMidtransConfig());
        setMidtransConfig(cfg);

        if (!cfg.configured) {
          const sandboxMidtransId = `${docId.slice(0, 32)}-${Date.now().toString(36)}`.slice(0, 50);
          await updateOrderDocSafe(docId, {
            midtransOrderId: sanitizeText(sandboxMidtransId, LIMITS.MAX_MIDTRANS_ID_LENGTH),
            paymentStatus: 'pending',
            updatedAt: serverTimestamp(),
          });

          setConfirmedReceipt((prev) =>
            prev
              ? {
                  ...prev,
                  paymentStatus: 'pending',
                  midtransOrderId: sandboxMidtransId,
                }
              : prev,
          );

          setSandboxModalOrder({
            orderId: docId,
            midtransOrderId: sandboxMidtransId,
            total,
            email: user.email,
            customerName: cleanName,
          });
          return;
        }

        const idToken = await user.getIdToken();
        const tx = await createMidtransTransaction(idToken, docId);

        await updateOrderDocSafe(docId, {
          midtransOrderId: sanitizeText(tx.midtransOrderId, LIMITS.MAX_MIDTRANS_ID_LENGTH),
          midtransSnapToken: sanitizeText(tx.token, LIMITS.MAX_SNAP_TOKEN_LENGTH),
          midtransRedirectUrl: sanitizeText(tx.redirectUrl, LIMITS.MAX_REDIRECT_URL_LENGTH),
          paymentStatus: 'pending',
          updatedAt: serverTimestamp(),
        });

        const snapCfg: MidtransConfigResponse = tx.snapJsUrl
          ? {
              ...cfg,
              snapJsUrl: tx.snapJsUrl,
              isProduction: tx.isProduction ?? cfg.isProduction,
            }
          : cfg;
        setMidtransConfig(snapCfg);

        setConfirmedReceipt((prev) =>
          prev
            ? {
                ...prev,
                paymentStatus: 'pending',
                midtransOrderId: tx.midtransOrderId,
                midtransSnapToken: tx.token,
                midtransRedirectUrl: tx.redirectUrl,
                midtransSnapJsUrl: snapCfg.snapJsUrl,
                midtransIsProduction: snapCfg.isProduction,
              }
            : prev,
        );

        await launchSnapPayment(docId, tx.token, tx.midtransOrderId, snapCfg, {
          total,
          email: user.email,
          customerName: cleanName,
        });
      } catch (midtransError) {
        const msg =
          midtransError instanceof Error
            ? midtransError.message
            : 'Gagal menghubungkan ke Midtrans.';
        const fallbackMidtransId = `${docId.slice(0, 32)}-${Date.now().toString(36)}`.slice(0, 50);
        setConfirmedReceipt((prev) =>
          prev
            ? {
                ...prev,
                gatewayError: msg,
                midtransOrderId: prev.midtransOrderId || fallbackMidtransId,
              }
            : prev,
        );
        setSandboxModalOrder({
          orderId: docId,
          midtransOrderId: fallbackMidtransId,
          total,
          email: user.email,
          customerName: cleanName,
          notice: `Popup pembayaran alternatif ditampilkan karena gateway mengembalikan kendala: ${msg}`,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResumePayment = async () => {
    if (!confirmedReceipt || !user) return;
    setSyncingPayment(true);
    try {
      const cfg = midtransConfig ?? (await fetchMidtransConfig());
      setMidtransConfig(cfg);

      if (!cfg.configured) {
        const fallbackMidtransId =
          confirmedReceipt.midtransOrderId ||
          `${confirmedReceipt.orderId.slice(0, 32)}-${Date.now().toString(36)}`.slice(0, 50);
        setSandboxModalOrder({
          orderId: confirmedReceipt.orderId,
          midtransOrderId: fallbackMidtransId,
          total: confirmedReceipt.total,
          email: confirmedReceipt.email,
          customerName: confirmedReceipt.customerName || customerName || user.displayName || 'Pelanggan',
        });
        return;
      }

      const idToken = await user.getIdToken();

      let snapToken = confirmedReceipt.midtransSnapToken;
      let midtransOrderId = confirmedReceipt.midtransOrderId;
      let snapCfg: MidtransConfigResponse = confirmedReceipt.midtransSnapJsUrl
        ? {
            ...cfg,
            snapJsUrl: confirmedReceipt.midtransSnapJsUrl,
            isProduction: confirmedReceipt.midtransIsProduction ?? cfg.isProduction,
          }
        : cfg;

      if (!snapToken || !midtransOrderId) {
        const tx = await createMidtransTransaction(idToken, confirmedReceipt.orderId);
        snapToken = tx.token;
        midtransOrderId = tx.midtransOrderId;
        if (tx.snapJsUrl) {
          snapCfg = {
            ...cfg,
            snapJsUrl: tx.snapJsUrl,
            isProduction: tx.isProduction ?? cfg.isProduction,
          };
          setMidtransConfig(snapCfg);
        }

        await updateOrderDocSafe(confirmedReceipt.orderId, {
          midtransOrderId: sanitizeText(tx.midtransOrderId, LIMITS.MAX_MIDTRANS_ID_LENGTH),
          midtransSnapToken: sanitizeText(tx.token, LIMITS.MAX_SNAP_TOKEN_LENGTH),
          midtransRedirectUrl: sanitizeText(tx.redirectUrl, LIMITS.MAX_REDIRECT_URL_LENGTH),
          paymentStatus: 'pending',
          updatedAt: serverTimestamp(),
        });

        setConfirmedReceipt((prev) =>
          prev
            ? {
                ...prev,
                midtransOrderId: tx.midtransOrderId,
                midtransSnapToken: tx.token,
                midtransRedirectUrl: tx.redirectUrl,
                midtransSnapJsUrl: snapCfg.snapJsUrl,
                midtransIsProduction: snapCfg.isProduction,
                gatewayError: undefined,
              }
            : prev,
        );
      }

      await launchSnapPayment(
        confirmedReceipt.orderId,
        snapToken,
        midtransOrderId,
        snapCfg,
        {
          total: confirmedReceipt.total,
          email: confirmedReceipt.email,
          customerName: confirmedReceipt.customerName || customerName || user.displayName || 'Pelanggan',
        },
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Gagal membuka pembayaran Midtrans.';
      const fallbackMidtransId =
        confirmedReceipt.midtransOrderId ||
        `${confirmedReceipt.orderId.slice(0, 32)}-${Date.now().toString(36)}`.slice(0, 50);
      setConfirmedReceipt((prev) => (prev ? { ...prev, gatewayError: msg } : prev));
      setSandboxModalOrder({
        orderId: confirmedReceipt.orderId,
        midtransOrderId: fallbackMidtransId,
        total: confirmedReceipt.total,
        email: confirmedReceipt.email,
        customerName: confirmedReceipt.customerName || customerName || user.displayName || 'Pelanggan',
        notice: `Popup pembayaran alternatif ditampilkan karena gateway mengembalikan kendala: ${msg}`,
      });
    } finally {
      setSyncingPayment(false);
    }
  };

  const handleCheckStatus = async () => {
    if (!confirmedReceipt || !user) return;
    setSyncingPayment(true);
    try {
      const cfg = midtransConfig ?? (await fetchMidtransConfig());
      setMidtransConfig(cfg);
      if (!cfg.configured) {
        onShowToast('Klik "Bayar via Midtrans" untuk memilih metode dan menyelesaikan pembayaran.');
        return;
      }

      const idToken = await user.getIdToken();
      const verified = await syncVerifiedStatusToOrder(
        confirmedReceipt.orderId,
        idToken,
        confirmedReceipt.midtransOrderId,
      );
      onShowToast(
        `Status pembayaran: ${formatPaymentStatusLabel(verified.paymentStatus)}.`,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Gagal memeriksa status Midtrans.';
      onShowToast(msg);
    } finally {
      setSyncingPayment(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#211b1b]/50 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Keranjang Belanja & Checkout"
    >
      <div className="w-full max-w-xl bg-[#fffdfa] h-full overflow-y-auto border-l border-[#e6dbce] flex flex-col">
        <div className="px-6 py-5 border-b border-[#eee6dc] flex items-center justify-between sticky top-0 bg-[#fffdfa] z-10">
          <div className="flex items-center gap-2.5">
            <ShoppingBag className="w-4 h-4 text-[#713b45]" />
            <h2 className="font-serif text-2xl font-semibold text-[#211b1b]">
              Keranjang Belanja & Checkout
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              setConfirmedReceipt(null);
              onClose();
            }}
            className="p-2 text-[#645a56] hover:text-[#211b1b] rounded-md cursor-pointer"
            aria-label="Tutup keranjang belanja"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 flex-1 space-y-6">
          {confirmedReceipt ? (
            <div className="bg-[#f7f2ec] border border-[#e6dbce] p-6 space-y-4">
              <div className="flex items-center gap-3 text-[#426b58]">
                <CheckCircle2 className="w-6 h-6 shrink-0" />
                <div>
                  <p className="text-xs uppercase tracking-[0.16em] font-semibold">
                    {confirmedReceipt.paymentStatus === 'paid'
                      ? 'Pembayaran Terverifikasi'
                      : 'Pesanan Tercatat'}
                  </p>
                  <h3 className="font-serif text-2xl text-[#211b1b]">
                    {confirmedReceipt.status}
                  </h3>
                </div>
              </div>

              <div className="border-t border-[#e0d5c8] pt-4 space-y-2 text-sm">
                <div className="flex justify-between gap-4">
                  <span className="text-[#746962]">ID Pesanan</span>
                  <span className="font-mono text-xs text-[#211b1b] font-medium">
                    {confirmedReceipt.orderId}
                  </span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-[#746962]">Email Akun</span>
                  <span className="text-[#211b1b]">{confirmedReceipt.email}</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-[#746962]">Kurir</span>
                  <span className="text-[#211b1b]">{confirmedReceipt.courier}</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-[#746962]">Metode Pembayaran</span>
                  <span className="text-[#211b1b]">{confirmedReceipt.payment}</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span className="text-[#746962]">Status Pembayaran</span>
                  <span className="font-semibold text-[#713b45]">
                    {formatPaymentStatusLabel(confirmedReceipt.paymentStatus)}
                  </span>
                </div>
                {confirmedReceipt.midtransPaymentType && (
                  <div className="flex justify-between gap-4">
                    <span className="text-[#746962]">Channel Midtrans</span>
                    <span className="font-mono text-xs uppercase text-[#211b1b]">
                      {confirmedReceipt.midtransPaymentType}
                    </span>
                  </div>
                )}
                {confirmedReceipt.midtransTransactionId && (
                  <div className="flex justify-between gap-4">
                    <span className="text-[#746962]">ID Transaksi Midtrans</span>
                    <span className="font-mono text-xs text-[#211b1b] truncate max-w-[220px]">
                      {confirmedReceipt.midtransTransactionId}
                    </span>
                  </div>
                )}
                <div className="flex justify-between gap-4 pt-2 border-t border-[#e0d5c8] text-base font-bold text-[#211b1b] tabular-nums">
                  <span>Total Pembayaran</span>
                  <span>{formatRupiah(confirmedReceipt.total)}</span>
                </div>
              </div>

              {confirmedReceipt.gatewayError && (
                <p className="text-xs leading-relaxed text-[#8d2f2f] bg-[#fdeceb] border border-[#f2c6c2] px-3.5 py-2.5">
                  {confirmedReceipt.gatewayError}
                </p>
              )}

              {confirmedReceipt.payment === MIDTRANS_PAYMENT_METHOD &&
                confirmedReceipt.status === 'Menunggu pembayaran' && (
                  <div className="space-y-2 pt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        disabled={syncingPayment}
                        onClick={() => void handleResumePayment()}
                        className="inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-[#713b45] hover:bg-[#5c2f38] text-white text-xs font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        <span>{syncingPayment ? 'Memproses...' : 'Bayar via Midtrans'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={syncingPayment}
                        onClick={() => void handleCheckStatus()}
                        className="inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-white border border-[#e0d5c8] hover:bg-[#f3ebe3] text-[#211b1b] text-xs font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Cek Status Bayar</span>
                      </button>
                    </div>

                    {isAllowedMidtransRedirectUrl(confirmedReceipt.midtransRedirectUrl) && (
                      <a
                        href={confirmedReceipt.midtransRedirectUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-[11px] font-semibold text-[#713b45] hover:underline"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Buka Halaman Pembayaran Midtrans di Tab Baru</span>
                      </a>
                    )}
                  </div>
                )}

              {confirmedReceipt.payment === DANA_PAYMENT_METHOD &&
                confirmedReceipt.danaWhatsappUrl && (
                  <div className="bg-[#eef7f1] border border-[#c6e2cf] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-[#1f5c39]">
                        Kirim Pesanan DANA ke WhatsApp Admin
                      </p>
                      <span className="font-mono text-[11px] font-semibold text-[#1f5c39] bg-white px-2 py-0.5 border border-[#c6e2cf]">
                        {ADMIN_WHATSAPP_NUMBER}
                      </span>
                    </div>

                    {confirmedReceipt.danaMessage && (
                      <pre className="text-[11px] leading-relaxed text-[#2c3b32] bg-white border border-[#d6eadc] p-3 whitespace-pre-wrap font-sans max-h-40 overflow-y-auto">
                        {confirmedReceipt.danaMessage}
                      </pre>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <a
                        href={confirmedReceipt.danaWhatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-[#1f7a47] hover:bg-[#186038] text-white text-xs font-semibold rounded-md transition-colors"
                      >
                        <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>Chat WhatsApp Admin</span>
                      </a>

                      <button
                        type="button"
                        onClick={() => {
                          if (!confirmedReceipt.danaMessage) return;
                          void navigator.clipboard
                            .writeText(confirmedReceipt.danaMessage)
                            .then(() => {
                              setCopiedDanaText(true);
                              onShowToast('Format pesanan DANA disalin.');
                              window.setTimeout(() => setCopiedDanaText(false), 2000);
                            })
                            .catch(() => {
                              onShowToast('Salin teks rincian pesanan di atas secara manual.');
                            });
                        }}
                        className="inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-white border border-[#c6e2cf] hover:bg-[#e5f3ea] text-[#1f5c39] text-xs font-semibold rounded-md transition-colors cursor-pointer"
                      >
                        {copiedDanaText ? (
                          <>
                            <Check className="w-3.5 h-3.5 shrink-0" />
                            <span>Tersalin</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 shrink-0" />
                            <span>Salin Rincian Pesanan</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

              <p className="text-xs text-[#645a56] leading-relaxed">
                {confirmedReceipt.payment === MIDTRANS_PAYMENT_METHOD
                  ? 'Pembayaran diverifikasi otomatis melalui Midtrans. Anda juga dapat memantau atau melanjutkan pembayaran dari menu Akun Saya.'
                  : `Klik "Chat WhatsApp Admin" di atas agar pesanan Anda langsung masuk ke WhatsApp admin (${ADMIN_WHATSAPP_NUMBER}) untuk proses pembayaran DANA.`}
              </p>

              <button
                type="button"
                onClick={() => {
                  setConfirmedReceipt(null);
                  onClose();
                }}
                className="w-full py-3 bg-[#211b1b] hover:bg-[#713b45] text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
              >
                Kembali ke Koleksi
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="py-16 text-center space-y-3">
              <p className="font-serif text-2xl text-[#211b1b]">Keranjang belanja masih kosong</p>
              <p className="text-sm text-[#746962]">
                Pilih parfum dari katalog untuk mulai memesan.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-2 px-5 py-2.5 bg-[#211b1b] text-white text-xs font-semibold rounded-md cursor-pointer"
              >
                Jelajahi Koleksi
              </button>
            </div>
          ) : (
            <>
              <div className="divide-y divide-[#eee6dc] border-b border-[#eee6dc]">
                {items.map((entry) => {
                  const available = getProductStock(entry.product, stockMap);
                  const isOut = available <= 0;
                  const exceeds = entry.quantity > available;

                  return (
                    <div key={entry.product.id} className="py-4 flex items-center justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] uppercase tracking-wider text-[#b58a55] font-semibold">
                          {entry.product.category}
                        </p>
                        <h3 className="font-serif text-lg font-semibold text-[#211b1b] truncate">
                          {entry.product.name}
                        </h3>
                        <p className="text-xs text-[#645a56] tabular-nums">
                          {formatRupiah(entry.product.price)} / botol ·{' '}
                          <span className={isOut || exceeds ? 'text-[#a33] font-semibold' : ''}>
                            {isOut ? 'Stok Habis (0)' : `Stok: ${available}`}
                          </span>
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="inline-flex items-center border border-[#e6dbce] rounded-md bg-[#faf7f2]">
                          <button
                            type="button"
                            onClick={() => onUpdateQty(entry.product.id, -1)}
                            className="p-2 text-[#211b1b] hover:bg-[#efe7dd] cursor-pointer"
                            aria-label={`Kurangi ${entry.product.name}`}
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="px-3 text-xs font-semibold tabular-nums">
                            {entry.quantity}
                          </span>
                          <button
                            type="button"
                            disabled={isOut || entry.quantity >= available}
                            onClick={() => onUpdateQty(entry.product.id, 1)}
                            className="p-2 text-[#211b1b] hover:bg-[#efe7dd] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            aria-label={`Tambah ${entry.product.name}`}
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => onRemoveItem(entry.product.id)}
                          className="p-2 text-[#a33] hover:bg-[#f8e9e7] rounded-md cursor-pointer"
                          aria-label={`Hapus ${entry.product.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {hasStockIssue && (
                <div className="bg-[#fdeceb] border border-[#f2c6c2] p-3.5 flex items-start gap-2.5 text-xs text-[#8d2f2f]">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Ada item dengan stok 0 (habis) atau melebihi stok tersedia. Hapus atau kurangi jumlah item sebelum checkout.
                  </span>
                </div>
              )}

              {!user ? (
                <div className="bg-[#f7f2ec] border border-[#e6dbce] p-5 space-y-3">
                  <p className="text-sm font-semibold text-[#211b1b]">
                    Login Firebase diperlukan untuk menyelesaikan pesanan
                  </p>
                  <p className="text-xs text-[#645a56] leading-relaxed">
                    Data nama, email, dan riwayat pesanan Anda akan terhubung otomatis dengan akun Google melalui Firebase Authentication.
                  </p>
                  <button
                    type="button"
                    onClick={() => void loginWithGoogle()}
                    className="w-full py-2.5 bg-[#713b45] hover:bg-[#5c2f38] text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
                  >
                    Masuk dengan Google
                  </button>
                </div>
              ) : (
                <form onSubmit={handlePlaceOrder} className="space-y-4">
                  <div className="bg-[#f7f2ec] px-4 py-3 text-xs text-[#5e5552] flex items-center justify-between gap-2">
                    <span>Akun pemesan (Firebase Auth)</span>
                    <span className="font-semibold text-[#211b1b] truncate">
                      {user.email}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold text-[#5e5552]">
                        Nama Penerima
                      </span>
                      <input
                        type="text"
                        required
                        maxLength={LIMITS.MAX_NAME_LENGTH}
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="Nama lengkap"
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                      />
                    </label>

                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold text-[#5e5552]">
                        Nomor WhatsApp
                      </span>
                      <input
                        type="tel"
                        required
                        maxLength={LIMITS.MAX_PHONE_LENGTH}
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="08xxxxxxxxxx"
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-[#5e5552]">
                      Alamat Pengiriman Lengkap
                    </span>
                    <textarea
                      required
                      rows={3}
                      maxLength={LIMITS.MAX_ADDRESS_LENGTH}
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Jalan, nomor rumah, kecamatan, kota, kode pos"
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                    />
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold text-[#5e5552]">
                        Kurir Ekspedisi
                      </span>
                      <select
                        value={courierId}
                        onChange={(e) => setCourierId(e.target.value)}
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                      >
                        {COURIER_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label} — {formatRupiah(opt.cost)}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold text-[#5e5552]">
                        Metode Pembayaran
                      </span>
                      <select
                        value={payment}
                        onChange={(e) => setPayment(e.target.value as PaymentMethod)}
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                      >
                        {PAYMENT_METHODS.map((method) => (
                          <option key={method} value={method}>
                            {method}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-[#645a56] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveAddressAsDefault}
                      onChange={(e) => setSaveAddressAsDefault(e.target.checked)}
                      className="accent-[#713b45]"
                    />
                    <span>Simpan nomor WhatsApp & alamat ke profil akun saya</span>
                  </label>

                  <div className="bg-[#f7f2ec] p-4 space-y-2 text-xs">
                    <div className="flex justify-between text-[#5e5552] tabular-nums">
                      <span>Subtotal Produk</span>
                      <span>{formatRupiah(subtotal)}</span>
                    </div>
                    <div className="flex justify-between text-[#5e5552] tabular-nums">
                      <span>Ongkir ({selectedCourier.label})</span>
                      <span>{formatRupiah(shipping)}</span>
                    </div>
                    <div className="flex justify-between pt-2 border-t border-[#e0d5c8] text-base font-bold text-[#211b1b] tabular-nums">
                      <span>Total Pembayaran</span>
                      <span>{formatRupiah(total)}</span>
                    </div>
                  </div>

                  {isMidtransSelected ? (
                    midtransConfig && !midtransConfig.configured ? (
                      <p className="text-[11px] leading-relaxed text-[#14467c] bg-[#eef5fc] px-3.5 py-2.5 border border-[#cfe0f3]">
                        Popup pembayaran Midtrans siap digunakan: mendukung E-Wallet (GoPay, DANA, OVO, ShopeePay), QRIS, Virtual Account Bank, Kartu, Gerai Retail, dan PayLater.
                      </p>
                    ) : (
                      <p className="text-[11px] leading-relaxed text-[#355647] bg-[#eef5f1] px-3.5 py-2.5 border border-[#cfe0d7]">
                        Pembayaran diproses aman lewat Midtrans Snap ({midtransConfig?.isProduction ? 'Production' : 'Sandbox'}): mendukung QRIS, Virtual Account BCA/BNI/BRI/Mandiri, GoPay, ShopeePay, dan Kartu Kredit.
                      </p>
                    )
                  ) : (
                    <p className="text-[11px] leading-relaxed text-[#1f5c39] bg-[#eef7f1] px-3.5 py-2.5 border border-[#c6e2cf]">
                      Pembayaran khusus metode <strong>DANA</strong>: pesanan yang Anda buat akan otomatis disiapkan menjadi pesan masuk ke chat WhatsApp Admin (<strong>{ADMIN_WHATSAPP_NUMBER}</strong>).
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || hasStockIssue}
                    className="w-full py-3 bg-[#211b1b] hover:bg-[#713b45] text-white text-xs font-semibold tracking-wide rounded-md transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {submitting
                      ? isMidtransSelected
                        ? 'Menyiapkan Pembayaran Midtrans...'
                        : 'Menyiapkan Pesanan DANA...'
                      : hasStockIssue
                        ? 'Periksa Stok Item di Keranjang'
                        : isMidtransSelected
                          ? 'Buat Pesanan & Bayar via Midtrans'
                          : `Buat Pesanan & Chat WhatsApp (${ADMIN_WHATSAPP_NUMBER})`}
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>

      <MidtransPaymentModal
        open={Boolean(sandboxModalOrder)}
        orderId={sandboxModalOrder?.orderId ?? ''}
        midtransOrderId={sandboxModalOrder?.midtransOrderId ?? ''}
        total={sandboxModalOrder?.total ?? 0}
        customerName={sandboxModalOrder?.customerName ?? ''}
        customerEmail={sandboxModalOrder?.email ?? ''}
        notice={sandboxModalOrder?.notice}
        onComplete={handleSandboxModalComplete}
      />
    </div>
  );
}
