import { useEffect, useState } from 'react';
import {
  CreditCard,
  LogOut,
  MessageCircle,
  Package,
  RefreshCw,
  ShieldCheck,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { db } from '../firebase';
import {
  ADMIN_WHATSAPP_NUMBER,
  buildDanaWhatsAppUrl,
  DANA_PAYMENT_METHOD,
  formatPaymentStatusLabel,
  formatRupiah,
  LIMITS,
  MIDTRANS_PAYMENT_METHOD,
  sanitizeText,
  type Order,
} from '../types';
import {
  createMidtransTransaction,
  fetchMidtransConfig,
  openMidtransSnap,
  verifyMidtransStatus,
  type MidtransVerifyResponse,
} from '../utils/midtrans';
import {
  MidtransPaymentModal,
  type SandboxPaymentResult,
} from './MidtransPaymentModal';

interface AccountDrawerProps {
  open: boolean;
  onClose: () => void;
  onShowToast: (message: string) => void;
}

export function AccountDrawer({ open, onClose, onShowToast }: AccountDrawerProps) {
  const {
    user,
    profile,
    authReady,
    isAdmin,
    authLoading,
    loginWithGoogle,
    logout,
    updateShippingProfile,
  } = useAuth();

  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [defaultAddress, setDefaultAddress] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [sandboxModalOrder, setSandboxModalOrder] = useState<{
    orderId: string;
    midtransOrderId: string;
    total: number;
    email: string;
    customerName: string;
    notice?: string;
  } | null>(null);

  useEffect(() => {
    setDisplayName(profile?.displayName || user?.displayName || '');
    setPhone(profile?.phone || '');
    setDefaultAddress(profile?.defaultAddress || '');
  }, [profile, user]);

  useEffect(() => {
    if (!open || !authReady || !user) {
      setOrders([]);
      return;
    }

    setLoadingOrders(true);
    const q = query(
      collection(db, 'orders'),
      where('customerUid', '==', user.uid),
      limit(25),
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Order, 'id'>),
        }));
        list.sort((a, b) => {
          const tA = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          const tB = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          return tB - tA;
        });
        setOrders(list);
        setLoadingOrders(false);
      },
      (error) => {
        setLoadingOrders(false);
        console.warn('Gagal memuat riwayat pesanan:', error);
      },
    );

    return unsubscribe;
  }, [open, authReady, user]);

  if (!open) return null;

  const handleSaveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user) return;
    setSavingProfile(true);
    try {
      await updateShippingProfile({
        displayName,
        phone,
        defaultAddress,
      });
      onShowToast('Profil pengiriman berhasil disimpan.');
    } catch (error) {
      console.error(error);
      onShowToast('Gagal menyimpan profil.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    try {
      await updateDoc(doc(db, 'orders', orderId), {
        status: 'Dibatalkan',
        paymentStatus: 'cancelled',
        updatedAt: serverTimestamp(),
      });
      onShowToast('Pesanan berhasil dibatalkan.');
    } catch (error) {
      console.error('Gagal membatalkan pesanan:', error);
      onShowToast('Gagal membatalkan pesanan.');
    }
  };

  const handleSyncMidtransOrder = async (order: Order) => {
    if (!user) return;
    setBusyOrderId(order.id);
    try {
      const cfg = await fetchMidtransConfig();
      if (!cfg.configured) {
        onShowToast('Klik "Bayar Sekarang" untuk membuka popup pembayaran.');
        return;
      }

      const idToken = await user.getIdToken();
      const verified = await verifyMidtransStatus(idToken, order.id, order.midtransOrderId);
      await updateDoc(doc(db, 'orders', order.id), {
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
      onShowToast(`Status pembayaran: ${formatPaymentStatusLabel(verified.paymentStatus)}.`);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Gagal memeriksa status Midtrans.';
      onShowToast(msg);
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleSandboxModalComplete = async (result: SandboxPaymentResult) => {
    const activeOrder = sandboxModalOrder;
    setSandboxModalOrder(null);
    if (!activeOrder) return;

    if (result.outcome === 'close') {
      onShowToast('Jendela pembayaran ditutup.');
      return;
    }

    const isPaid = result.outcome === 'success';
    const nextStatus = isPaid ? 'Diproses' : 'Menunggu pembayaran';
    const nextPaymentStatus = isPaid ? 'paid' : 'pending';

    try {
      await updateDoc(doc(db, 'orders', activeOrder.orderId), {
        status: nextStatus,
        paymentStatus: nextPaymentStatus,
        midtransOrderId: sanitizeText(activeOrder.midtransOrderId, LIMITS.MAX_MIDTRANS_ID_LENGTH),
        midtransTransactionId: sanitizeText(result.transactionId || '', LIMITS.MAX_MIDTRANS_ID_LENGTH),
        midtransPaymentType: sanitizeText(result.paymentType || '', LIMITS.MAX_PAYMENT_TYPE_LENGTH),
        paidAt: sanitizeText(
          isPaid ? result.settlementTime || new Date().toISOString() : '',
          LIMITS.MAX_PAID_AT_LENGTH,
        ),
        updatedAt: serverTimestamp(),
      });
      onShowToast(
        isPaid
          ? 'Pembayaran berhasil dan terverifikasi.'
          : 'Menunggu penyelesaian pembayaran.',
      );
    } catch (error) {
      console.error('Gagal memperbarui status pembayaran:', error);
      onShowToast('Status pembayaran gagal disimpan.');
    }
  };

  const handlePayWithMidtrans = async (order: Order) => {
    if (!user) return;
    setBusyOrderId(order.id);
    try {
      const cfg = await fetchMidtransConfig();
      if (!cfg.configured) {
        const fallbackMidtransId =
          order.midtransOrderId ||
          `${order.id.slice(0, 32)}-${Date.now().toString(36)}`.slice(0, 50);
        setSandboxModalOrder({
          orderId: order.id,
          midtransOrderId: fallbackMidtransId,
          total: order.total,
          email: order.customerEmail || user.email || '',
          customerName: order.customerName || user.displayName || 'Pelanggan',
        });
        return;
      }

      const idToken = await user.getIdToken();

      let snapToken = order.midtransSnapToken;
      let midtransOrderId = order.midtransOrderId;
      let snapCfg = cfg;

      if (!snapToken || !midtransOrderId) {
        const tx = await createMidtransTransaction(idToken, order.id);
        snapToken = tx.token;
        midtransOrderId = tx.midtransOrderId;
        if (tx.snapJsUrl) {
          snapCfg = {
            ...cfg,
            snapJsUrl: tx.snapJsUrl,
            isProduction: tx.isProduction ?? cfg.isProduction,
          };
        }

        await updateDoc(doc(db, 'orders', order.id), {
          midtransOrderId: sanitizeText(tx.midtransOrderId, LIMITS.MAX_MIDTRANS_ID_LENGTH),
          midtransSnapToken: sanitizeText(tx.token, LIMITS.MAX_SNAP_TOKEN_LENGTH),
          midtransRedirectUrl: sanitizeText(tx.redirectUrl, LIMITS.MAX_REDIRECT_URL_LENGTH),
          paymentStatus: 'pending',
          updatedAt: serverTimestamp(),
        }).catch((err) => console.warn('Gagal simpan token Snap:', err));
      }

      const outcome = await openMidtransSnap(snapToken, snapCfg);
      let verified: MidtransVerifyResponse | null = null;
      try {
        verified = await verifyMidtransStatus(idToken, order.id, midtransOrderId);
        await updateDoc(doc(db, 'orders', order.id), {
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
      } catch (err) {
        console.warn('Gagal memverifikasi status Midtrans:', err);
      }

      if (outcome.outcome === 'success' || verified?.paymentStatus === 'paid') {
        onShowToast('Pembayaran Midtrans berhasil dan terverifikasi.');
      } else if (outcome.outcome === 'error' || verified?.paymentStatus === 'failed') {
        const reason = outcome.result?.status_message || 'Kendala dari jendela Snap Midtrans';
        const fallbackMidtransId =
          midtransOrderId ||
          `${order.id.slice(0, 32)}-${Date.now().toString(36)}`.slice(0, 50);
        setSandboxModalOrder({
          orderId: order.id,
          midtransOrderId: fallbackMidtransId,
          total: order.total,
          email: order.customerEmail || user.email || '',
          customerName: order.customerName || user.displayName || 'Pelanggan',
          notice: `Popup pembayaran dialihkan karena Midtrans Snap mengembalikan kendala (${reason}). Pilih metode di bawah untuk menyelesaikan pembayaran.`,
        });
      } else if (outcome.outcome === 'pending' || verified?.paymentStatus === 'pending') {
        onShowToast('Menunggu penyelesaian pembayaran.');
      } else {
        onShowToast('Jendela pembayaran ditutup.');
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Gagal membuka pembayaran Midtrans.';
      const fallbackMidtransId =
        order.midtransOrderId ||
        `${order.id.slice(0, 32)}-${Date.now().toString(36)}`.slice(0, 50);
      setSandboxModalOrder({
        orderId: order.id,
        midtransOrderId: fallbackMidtransId,
        total: order.total,
        email: order.customerEmail || user.email || '',
        customerName: order.customerName || user.displayName || 'Pelanggan',
        notice: `Popup pembayaran alternatif ditampilkan karena gateway mengembalikan kendala: ${msg}`,
      });
    } finally {
      setBusyOrderId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#211b1b]/50 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Profil Akun Firebase & Riwayat Pesanan"
    >
      <div className="w-full max-w-lg bg-[#fffdfa] h-full overflow-y-auto border-l border-[#e6dbce] flex flex-col">
        <div className="px-6 py-5 border-b border-[#eee6dc] flex items-center justify-between sticky top-0 bg-[#fffdfa] z-10">
          <div className="flex items-center gap-2.5">
            <UserIcon className="w-4 h-4 text-[#713b45]" />
            <h2 className="font-serif text-2xl font-semibold text-[#211b1b]">
              Akun & Pesanan
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-[#645a56] hover:text-[#211b1b] rounded-md cursor-pointer"
            aria-label="Tutup panel akun"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6 flex-1">
          {!user ? (
            <div className="bg-[#f7f2ec] border border-[#e6dbce] p-6 space-y-4 text-center">
              <div className="w-12 h-12 rounded-full bg-[#efe5db] mx-auto flex items-center justify-center text-[#713b45]">
                <UserIcon className="w-6 h-6" />
              </div>
              <h3 className="font-serif text-2xl text-[#211b1b]">
                Masuk dengan Akun Google
              </h3>
              <p className="text-xs text-[#645a56] leading-relaxed max-w-sm mx-auto">
                Login menggunakan Firebase Authentication untuk menyimpan data profil pengiriman, memantau status pesanan, dan akses cepat saat checkout.
              </p>
              <button
                type="button"
                disabled={authLoading}
                onClick={() => void loginWithGoogle()}
                className="w-full py-3 bg-[#211b1b] hover:bg-[#713b45] text-white text-xs font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                {authLoading ? 'Menghubungkan...' : 'Masuk dengan Google (Firebase Auth)'}
              </button>
            </div>
          ) : (
            <>
              <section className="bg-[#f7f2ec] border border-[#e6dbce] p-5 space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    {user.photoURL ? (
                      <img
                        src={user.photoURL}
                        alt={profile?.displayName || user.displayName || 'Foto Profil'}
                        referrerPolicy="no-referrer"
                        className="w-12 h-12 rounded-full object-cover border border-[#e0d5c8] shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-full bg-[#713b45] text-white flex items-center justify-center font-serif text-xl shrink-0">
                        {(profile?.displayName || user.email || 'U')[0].toUpperCase()}
                      </div>
                    )}

                    <div className="min-w-0">
                      <h3 className="font-serif text-xl font-semibold text-[#211b1b] truncate">
                        {profile?.displayName || user.displayName || 'Pengguna'}
                      </h3>
                      <p className="text-xs text-[#645a56] truncate">{user.email}</p>
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-[#5e5552]">
                        <span className="inline-flex items-center gap-1 text-[#426b58] font-medium">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          {user.emailVerified ? 'Auth Terverifikasi' : 'Belum Terverifikasi'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-[#713b45]">
                          {isAdmin ? 'Admin Toko' : 'Pelanggan'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void logout()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#713b45] bg-white border border-[#e6dbce] hover:bg-[#f3ebe3] rounded-md cursor-pointer shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Keluar</span>
                  </button>
                </div>

                <div className="pt-3 border-t border-[#e0d5c8] grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-[#645a56]">
                  <div>
                    <span className="block text-[#827878]">UID Firebase Auth</span>
                    <span className="font-mono text-[#211b1b] break-all">{user.uid}</span>
                  </div>
                  <div>
                    <span className="block text-[#827878]">Provider Login</span>
                    <span className="text-[#211b1b] font-medium">
                      {user.providerData[0]?.providerId || 'google.com'}
                    </span>
                  </div>
                </div>
              </section>

              <section className="space-y-3">
                <h3 className="font-serif text-xl font-semibold text-[#211b1b]">
                  Data Pengiriman Tersimpan
                </h3>
                <form onSubmit={handleSaveProfile} className="space-y-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-[#5e5552]">Nama Lengkap</span>
                    <input
                      type="text"
                      required
                      maxLength={LIMITS.MAX_NAME_LENGTH}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-[#5e5552]">Nomor WhatsApp</span>
                    <input
                      type="tel"
                      maxLength={LIMITS.MAX_PHONE_LENGTH}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="08xxxxxxxxxx"
                      className="w-full px-3.5 py-2 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-[#5e5552]">Alamat Utama</span>
                    <textarea
                      rows={2}
                      maxLength={LIMITS.MAX_ADDRESS_LENGTH}
                      value={defaultAddress}
                      onChange={(e) => setDefaultAddress(e.target.value)}
                      placeholder="Alamat lengkap pengiriman"
                      className="w-full px-3.5 py-2 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="px-5 py-2.5 bg-[#211b1b] hover:bg-[#713b45] text-white text-xs font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {savingProfile ? 'Menyimpan...' : 'Simpan Data Akun'}
                  </button>
                </form>
              </section>

              <section className="space-y-3 pt-4 border-t border-[#eee6dc]">
                <div className="flex items-center justify-between">
                  <h3 className="font-serif text-xl font-semibold text-[#211b1b] flex items-center gap-2">
                    <Package className="w-4 h-4 text-[#b58a55]" />
                    <span>Riwayat Pesanan Saya</span>
                  </h3>
                  <span className="text-xs text-[#827878] tabular-nums">
                    {orders.length} pesanan
                  </span>
                </div>

                {loadingOrders ? (
                  <p className="text-xs text-[#746962]">Memuat riwayat pesanan...</p>
                ) : orders.length === 0 ? (
                  <p className="text-xs text-[#746962] bg-[#faf7f2] border border-[#eee6dc] p-4">
                    Belum ada pesanan yang dibuat dengan akun ini.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {orders.map((order) => {
                      const isMidtrans = order.payment === MIDTRANS_PAYMENT_METHOD;
                      const isDana = order.payment === DANA_PAYMENT_METHOD;
                      const isAwaitingPayment = order.status === 'Menunggu pembayaran';
                      const canSendDanaWa =
                        isDana &&
                        order.status !== 'Dibatalkan' &&
                        order.status !== 'Selesai';
                      const canCancel =
                        order.status === 'Menunggu pembayaran' ||
                        order.status === 'Menunggu konfirmasi';
                      const isBusy = busyOrderId === order.id;

                      return (
                        <div
                          key={order.id}
                          className="border border-[#eee6dc] bg-[#faf7f2] p-4 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-mono text-[#645a56] truncate">
                              #{order.id.slice(0, 10)}
                            </span>
                            <span className="font-semibold text-[#713b45]">
                              {order.status}
                            </span>
                          </div>
                          <div className="text-xs text-[#211b1b] space-y-0.5">
                            {order.items.map((item, idx) => (
                              <div key={`${item.productId}-${idx}`} className="flex justify-between">
                                <span>
                                  {item.name} × {item.quantity}
                                </span>
                                <span className="tabular-nums">
                                  {formatRupiah(item.price * item.quantity)}
                                </span>
                              </div>
                            ))}
                          </div>
                          <div className="pt-2 border-t border-[#e6dbce] flex items-center justify-between text-xs gap-2">
                            <span className="text-[#645a56] truncate">
                              {order.payment}
                              {order.paymentStatus
                                ? ` · ${formatPaymentStatusLabel(order.paymentStatus)}`
                                : ''}
                              {order.midtransPaymentType
                                ? ` (${order.midtransPaymentType.toUpperCase()})`
                                : ''}
                            </span>
                            <span className="font-bold text-[#211b1b] tabular-nums shrink-0">
                              Total: {formatRupiah(order.total)}
                            </span>
                          </div>
                          {(isMidtrans || canSendDanaWa || canCancel) && (
                            <div className="pt-1 flex flex-wrap items-center gap-3">
                              {isMidtrans && isAwaitingPayment && (
                                <>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handlePayWithMidtrans(order)}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#713b45] hover:bg-[#5c2f38] text-white text-[11px] font-semibold rounded-md cursor-pointer disabled:opacity-50"
                                  >
                                    <CreditCard className="w-3 h-3" />
                                    <span>{isBusy ? 'Memproses...' : 'Bayar Sekarang'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleSyncMidtransOrder(order)}
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#5e5552] hover:text-[#211b1b] cursor-pointer disabled:opacity-50"
                                  >
                                    <RefreshCw className="w-3 h-3" />
                                    <span>Cek Status</span>
                                  </button>
                                </>
                              )}
                              {canSendDanaWa && (
                                <a
                                  href={buildDanaWhatsAppUrl({
                                    orderId: order.id,
                                    customerName: order.customerName,
                                    customerEmail: order.customerEmail,
                                    phone: order.phone,
                                    address: order.address,
                                    courier: order.courier,
                                    items: order.items,
                                    subtotal: order.subtotal,
                                    shipping: order.shipping,
                                    total: order.total,
                                  })}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1f7a47] hover:bg-[#186038] text-white text-[11px] font-semibold rounded-md"
                                >
                                  <MessageCircle className="w-3 h-3" />
                                  <span>Chat WhatsApp Admin ({ADMIN_WHATSAPP_NUMBER})</span>
                                </a>
                              )}
                              {canCancel && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleCancelOrder(order.id)}
                                  className="text-[11px] font-semibold text-[#a33] hover:underline cursor-pointer disabled:opacity-50"
                                >
                                  Batalkan Pesanan
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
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
