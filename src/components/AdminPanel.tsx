import { useEffect, useState } from 'react';
import { Edit3, PackageCheck, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { STARTER_PRODUCTS } from '../data/starterProducts';
import { db } from '../firebase';
import {
  formatPaymentStatusLabel,
  formatRupiah,
  getProductAudience,
  getProductStock,
  LIMITS,
  MIDTRANS_PAYMENT_METHOD,
  ORDER_STATUSES,
  sanitizeText,
  type Order,
  type OrderStatus,
  type Product,
} from '../types';
import { verifyMidtransStatus } from '../utils/midtrans';

interface AdminPanelProps {
  products: Product[];
  stockMap: Record<string, number>;
  onUpdateStock: (productId: string, stock: number) => void;
  onShowToast: (message: string) => void;
}

function stripAudiencePrefix(rawCategory: string): string {
  return rawCategory.replace(/^(Pria|Wanita|Unisex)\s*[·|-]\s*/i, '').trim();
}

export function AdminPanel({
  products,
  stockMap,
  onUpdateStock,
  onShowToast,
}: AdminPanelProps) {
  const { user, isAdmin } = useAuth();
  const [activeTab, setActiveTab] = useState<'catalog' | 'orders'>('catalog');
  const [editId, setEditId] = useState<string>('');
  const [name, setName] = useState('');
  const [audience, setAudience] = useState<'Wanita' | 'Pria' | 'Unisex'>('Wanita');
  const [category, setCategory] = useState('');
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('15');
  const [sold, setSold] = useState('0');
  const [tag, setTag] = useState('Collection');
  const [image, setImage] = useState('');
  const [desc, setDesc] = useState('');
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [syncingOrderId, setSyncingOrderId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [adminOrders, setAdminOrders] = useState<Order[]>([]);

  useEffect(() => {
    if (!isAdmin || activeTab !== 'orders') return;

    const q = query(collection(db, 'orders'), limit(50));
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
        setAdminOrders(list);
      },
      (error) => {
        console.warn('Gagal memuat pesanan admin:', error);
      },
    );

    return unsubscribe;
  }, [isAdmin, activeTab]);

  if (!isAdmin) return null;

  const resetForm = () => {
    setEditId('');
    setName('');
    setAudience('Wanita');
    setCategory('');
    setPrice('');
    setStock('15');
    setSold('0');
    setTag('Collection');
    setImage('');
    setDesc('');
  };

  const handleEdit = (p: Product) => {
    setEditId(p.id);
    setName(p.name || '');
    setAudience(getProductAudience(p));
    setCategory(stripAudiencePrefix(p.category || ''));
    setPrice(String(p.price ?? 0));
    setStock(String(getProductStock(p, stockMap)));
    setSold(String(p.sold ?? 0));
    setTag(p.tag || 'Collection');
    setImage(p.image || '');
    setDesc(p.desc || '');
  };

  const handleSaveProduct = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleanName = sanitizeText(name, LIMITS.MAX_NAME_LENGTH);
    const aromaPart = stripAudiencePrefix(category || 'Eau de Parfum') || 'Eau de Parfum';
    const cleanCategory = sanitizeText(`${audience} · ${aromaPart}`, LIMITS.MAX_CATEGORY_LENGTH);
    const cleanPrice = Number(price);
    const cleanStock = Math.max(0, Math.min(1000000, Math.floor(Number(stock) || 0)));
    const cleanSold = Math.max(0, Math.floor(Number(sold) || 0));
    const cleanTag = sanitizeText(
      cleanStock === 0 ? 'Stok Habis' : tag === 'Stok Habis' ? 'Collection' : tag || 'Collection',
      LIMITS.MAX_TAG_LENGTH,
    );
    const cleanImage = sanitizeText(image, LIMITS.MAX_IMAGE_LENGTH);
    const cleanDesc = sanitizeText(desc, LIMITS.MAX_DESC_LENGTH);

    if (!cleanName || !Number.isFinite(cleanPrice) || cleanPrice < 0) {
      onShowToast('Periksa nama dan harga produk.');
      return;
    }

    setSaving(true);
    try {
      if (editId) {
        const old = products.find((p) => p.id === editId);
        const baseUpdate = {
          name: cleanName,
          category: cleanCategory,
          price: cleanPrice,
          sold: cleanSold,
          rating: Number(old?.rating ?? 5),
          reviews: Math.max(0, Math.floor(Number(old?.reviews ?? 0))),
          tag: cleanTag,
          image: cleanImage,
          desc: cleanDesc,
          updatedAt: serverTimestamp(),
        };

        try {
          await updateDoc(doc(db, 'products', editId), {
            ...baseUpdate,
            stock: cleanStock,
          });
        } catch {
          await updateDoc(doc(db, 'products', editId), baseUpdate);
        }
        onUpdateStock(editId, cleanStock);
        onShowToast('Produk & stok berhasil diperbarui.');
      } else {
        const baseCreate = {
          name: cleanName,
          category: cleanCategory,
          price: cleanPrice,
          sold: cleanSold,
          rating: 5,
          reviews: 0,
          tag: cleanTag,
          image: cleanImage,
          desc: cleanDesc,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        let createdId = '';
        try {
          const ref = await addDoc(collection(db, 'products'), {
            ...baseCreate,
            stock: cleanStock,
          });
          createdId = ref.id;
        } catch {
          const ref = await addDoc(collection(db, 'products'), baseCreate);
          createdId = ref.id;
        }
        if (createdId) {
          onUpdateStock(createdId, cleanStock);
        }
        onShowToast('Produk baru berhasil ditambahkan.');
      }
      resetForm();
    } catch (error) {
      console.error('Gagal menyimpan produk:', error);
      onShowToast('Gagal menyimpan produk ke Firestore.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    try {
      await deleteDoc(doc(db, 'products', productId));
      setConfirmDeleteId(null);
      if (editId === productId) resetForm();
      onShowToast('Produk dihapus dari katalog.');
    } catch (error) {
      console.error('Gagal menghapus produk:', error);
      onShowToast('Gagal menghapus produk.');
    }
  };

  const handleSeedStarterCatalog = async () => {
    setSeeding(true);
    const writeStarterBatch = async (includeStock: boolean) => {
      const batch = writeBatch(db);
      STARTER_PRODUCTS.forEach((item) => {
        const ref = doc(db, 'products', item.id);
        const baseDoc = {
          name: sanitizeText(item.name, LIMITS.MAX_NAME_LENGTH),
          category: sanitizeText(item.category, LIMITS.MAX_CATEGORY_LENGTH),
          price: Number(item.price),
          sold: Math.floor(item.sold),
          rating: Number(item.rating),
          reviews: Math.floor(item.reviews),
          desc: sanitizeText(item.desc, LIMITS.MAX_DESC_LENGTH),
          image: sanitizeText(item.image, LIMITS.MAX_IMAGE_LENGTH),
          tag: sanitizeText(item.tag, LIMITS.MAX_TAG_LENGTH),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        batch.set(
          ref,
          includeStock ? { ...baseDoc, stock: Math.max(0, Math.floor(item.stock ?? 15)) } : baseDoc,
        );
      });
      await batch.commit();
    };

    try {
      try {
        await writeStarterBatch(true);
      } catch {
        await writeStarterBatch(false);
      }
      STARTER_PRODUCTS.forEach((item) => {
        onUpdateStock(item.id, Math.max(0, Math.floor(item.stock ?? 15)));
      });
      onShowToast('8 parfum bawaan berhasil dimuat ke Firestore.');
    } catch (error) {
      console.error('Gagal memuat katalog awal:', error);
      onShowToast('Gagal memuat katalog awal ke Firestore.');
    } finally {
      setSeeding(false);
    }
  };

  const handleUpdateOrderStatus = async (orderId: string, newStatus: OrderStatus) => {
    try {
      await updateDoc(doc(db, 'orders', orderId), {
        status: newStatus,
        updatedAt: serverTimestamp(),
      });
      onShowToast(`Status pesanan diperbarui ke "${newStatus}".`);
    } catch (error) {
      console.error('Gagal memperbarui status pesanan:', error);
      onShowToast('Gagal memperbarui status pesanan.');
    }
  };

  const handleSyncMidtransOrder = async (order: Order) => {
    if (!user) return;
    setSyncingOrderId(order.id);
    try {
      const idToken = await user.getIdToken();
      const verified = await verifyMidtransStatus(idToken, order.id, order.midtransOrderId);
      const nextStatus: OrderStatus =
        verified.paymentStatus === 'paid' &&
        (order.status === 'Menunggu pembayaran' || order.status === 'Menunggu konfirmasi')
          ? 'Diproses'
          : verified.paymentStatus === 'expired' ||
              verified.paymentStatus === 'cancelled' ||
              verified.paymentStatus === 'failed'
            ? 'Dibatalkan'
            : order.status;

      await updateDoc(doc(db, 'orders', order.id), {
        status: nextStatus,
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

      onShowToast(
        `Midtrans disinkronkan: ${formatPaymentStatusLabel(verified.paymentStatus)}.`,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Gagal menyinkronkan Midtrans.';
      onShowToast(msg);
    } finally {
      setSyncingOrderId(null);
    }
  };

  return (
    <section
      id="admin"
      className="mt-16 bg-[#f2ebe3] border border-[#e6dbce] p-6 sm:p-8 space-y-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-[#b58a55] font-semibold">
            Store Management
          </p>
          <h2 className="font-serif text-3xl text-[#211b1b] mt-1">
            Panel Admin Toko
          </h2>
          <p className="text-xs text-[#645a56] mt-1">
            Kelola katalog parfum, kategori pria/wanita, stok, dan pantau pesanan pelanggan secara langsung.
          </p>
        </div>

        <div className="inline-flex p-1 bg-[#e8dfd5] rounded-md self-start">
          <button
            type="button"
            onClick={() => setActiveTab('catalog')}
            className={`px-4 py-2 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'catalog'
                ? 'bg-[#fffdfa] text-[#211b1b] shadow-sm'
                : 'text-[#645a56] hover:text-[#211b1b]'
            }`}
          >
            Katalog ({products.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('orders')}
            className={`px-4 py-2 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'orders'
                ? 'bg-[#fffdfa] text-[#211b1b] shadow-sm'
                : 'text-[#645a56] hover:text-[#211b1b]'
            }`}
          >
            Pesanan Masuk
          </button>
        </div>
      </div>

      {activeTab === 'catalog' ? (
        <div className="bg-[#fffdfa] border border-[#e6dbce] p-6 space-y-6">
          {products.length === 0 && (
            <div className="bg-[#f7f2ec] border border-[#e6dbce] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-[#211b1b]">
                  Katalog Firestore masih kosong
                </p>
                <p className="text-xs text-[#645a56]">
                  Isi database dengan 8 koleksi parfum awal High Parfums atau tambahkan secara manual.
                </p>
              </div>
              <button
                type="button"
                disabled={seeding}
                onClick={() => void handleSeedStarterCatalog()}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#713b45] hover:bg-[#5c2f38] text-white text-xs font-semibold rounded-md cursor-pointer shrink-0 disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{seeding ? 'Menyiapkan...' : 'Muat Katalog Awal'}</span>
              </button>
            </div>
          )}

          <form onSubmit={handleSaveProduct} className="space-y-4">
            <h3 className="font-serif text-xl font-semibold text-[#211b1b]">
              {editId ? 'Edit Parfum' : 'Tambah Parfum Baru'}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-[#5e5552]">Nama Parfum</span>
                <input
                  type="text"
                  required
                  maxLength={LIMITS.MAX_NAME_LENGTH}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Velvet Rose"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[#5e5552]">Target Kategori</span>
                  <select
                    value={audience}
                    onChange={(e) => setAudience(e.target.value as 'Wanita' | 'Pria' | 'Unisex')}
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                  >
                    <option value="Wanita">Wanita</option>
                    <option value="Pria">Pria</option>
                    <option value="Unisex">Unisex</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[#5e5552]">Jenis Aroma</span>
                  <input
                    type="text"
                    maxLength={LIMITS.MAX_CATEGORY_LENGTH}
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="Floral · EDP"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-[#5e5552]">Harga (IDR)</span>
                <input
                  type="number"
                  required
                  min={0}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="189000"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                />
              </label>

              <div className="grid grid-cols-3 gap-2.5">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[#5e5552]">Stok</span>
                  <input
                    type="number"
                    min={0}
                    max={1000000}
                    value={stock}
                    onChange={(e) => setStock(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[#5e5552]">Terjual</span>
                  <input
                    type="number"
                    min={0}
                    value={sold}
                    onChange={(e) => setSold(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[#5e5552]">Label</span>
                  <input
                    type="text"
                    maxLength={LIMITS.MAX_TAG_LENGTH}
                    value={tag}
                    onChange={(e) => setTag(e.target.value)}
                    placeholder="Best seller"
                    className="w-full px-3 py-2.5 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                  />
                </label>
              </div>

              <label className="block space-y-1 sm:col-span-2">
                <span className="text-xs font-semibold text-[#5e5552]">
                  URL Foto Produk (opsional)
                </span>
                <input
                  type="text"
                  maxLength={LIMITS.MAX_IMAGE_LENGTH}
                  value={image}
                  onChange={(e) => setImage(e.target.value)}
                  placeholder="https://... atau kosongkan untuk ilustrasi botol bawaan"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                />
              </label>

              <label className="block space-y-1 sm:col-span-2">
                <span className="text-xs font-semibold text-[#5e5552]">Deskripsi Singkat</span>
                <textarea
                  rows={2}
                  maxLength={LIMITS.MAX_DESC_LENGTH}
                  value={desc}
                  onChange={(e) => setDesc(e.target.value)}
                  placeholder="Deskripsikan karakter aroma parfum"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#211b1b] hover:bg-[#713b45] text-white text-xs font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>
                  {saving
                    ? 'Menyimpan...'
                    : editId
                      ? 'Simpan Perubahan'
                      : 'Simpan Produk'}
                </span>
              </button>

              {editId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-4 py-2.5 bg-[#f3ebe3] text-[#713b45] text-xs font-semibold rounded-md cursor-pointer"
                >
                  Batal Edit
                </button>
              )}
            </div>
          </form>

          <div className="pt-4 border-t border-[#eee6dc] divide-y divide-[#eee6dc]">
            {products.map((p) => {
              const currentStock = getProductStock(p, stockMap);
              return (
                <div
                  key={p.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-sm text-[#211b1b] truncate">{p.name}</p>
                    <p className="text-xs text-[#746962] tabular-nums">
                      {formatRupiah(p.price)} · {p.category} ·{' '}
                      <span className={currentStock <= 0 ? 'text-[#a33] font-semibold' : ''}>
                        {currentStock <= 0 ? 'Stok: 0 (Habis)' : `Stok: ${currentStock}`}
                      </span>{' '}
                      · Terjual {p.sold}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleEdit(p)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#713b45] bg-[#f3ebe3] hover:bg-[#e8dcd0] rounded-md cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>

                    {confirmDeleteId === p.id ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleDeleteProduct(p.id)}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-[#a33] rounded-md cursor-pointer"
                        >
                          Konfirmasi Hapus
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2.5 py-1.5 text-xs text-[#645a56] bg-[#faf7f2] border border-[#e6dbce] rounded-md cursor-pointer"
                        >
                          Batal
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(p.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#a33] bg-[#f8e9e7] hover:bg-[#f2dad7] rounded-md cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Hapus</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="bg-[#fffdfa] border border-[#e6dbce] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-serif text-xl font-semibold text-[#211b1b] flex items-center gap-2">
              <PackageCheck className="w-4 h-4 text-[#b58a55]" />
              <span>Daftar Pesanan Pelanggan</span>
            </h3>
            <span className="text-xs text-[#827878] tabular-nums">
              {adminOrders.length} pesanan
            </span>
          </div>

          {adminOrders.length === 0 ? (
            <p className="text-xs text-[#746962]">Belum ada pesanan masuk.</p>
          ) : (
            <div className="divide-y divide-[#eee6dc]">
              {adminOrders.map((order) => (
                <div key={order.id} className="py-4 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-[#211b1b]">
                        {order.customerName}{' '}
                        <span className="font-normal text-xs text-[#746962]">
                          ({order.customerEmail})
                        </span>
                      </p>
                      <p className="text-xs text-[#746962]">
                        WA: {order.phone} · {order.courier} · {order.payment}
                      </p>
                      {(order.paymentStatus || order.midtransPaymentType || order.midtransTransactionId) && (
                        <p className="text-[11px] text-[#713b45] font-medium mt-0.5">
                          Bayar: {formatPaymentStatusLabel(order.paymentStatus)}
                          {order.midtransPaymentType
                            ? ` · ${order.midtransPaymentType.toUpperCase()}`
                            : ''}
                          {order.midtransTransactionId
                            ? ` · Tx ${order.midtransTransactionId}`
                            : ''}
                        </p>
                      )}
                      <p className="text-xs text-[#746962] mt-0.5">{order.address}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      <span className="text-sm font-bold text-[#211b1b] tabular-nums">
                        {formatRupiah(order.total)}
                      </span>
                      {order.payment === MIDTRANS_PAYMENT_METHOD && (
                        <button
                          type="button"
                          disabled={syncingOrderId === order.id}
                          onClick={() => void handleSyncMidtransOrder(order)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#713b45] bg-[#f3ebe3] hover:bg-[#e8dcd0] rounded-md cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>
                            {syncingOrderId === order.id ? 'Cek...' : 'Cek Midtrans'}
                          </span>
                        </button>
                      )}
                      <select
                        value={order.status}
                        onChange={(e) =>
                          void handleUpdateOrderStatus(order.id, e.target.value as OrderStatus)
                        }
                        className="px-3 py-1.5 text-xs bg-white border border-[#e6dbce] rounded-md font-semibold text-[#713b45]"
                        aria-label={`Ubah status pesanan ${order.id}`}
                      >
                        {ORDER_STATUSES.map((status) => (
                          <option key={status} value={status}>
                            {status}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <p className="text-xs text-[#5e5552]">
                    Item: {order.items.map((i) => `${i.name} ×${i.quantity}`).join(', ')}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
