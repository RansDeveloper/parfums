import { useEffect, useMemo, useState } from 'react';
import {
  Heart,
  MessageSquare,
  Minus,
  Plus,
  ShoppingBag,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
} from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  formatRupiah,
  LIMITS,
  sanitizeText,
  type Product,
  type ProductReview,
} from '../types';
import { FragranceArtwork } from './FragranceArtwork';

interface ProductDetailModalProps {
  product: Product | null;
  isFavorite: boolean;
  favoriteBusy: boolean;
  onClose: () => void;
  onAddToCart: (product: Product, quantity: number) => void;
  onOrderNow: (product: Product, quantity: number) => void;
  onToggleFavorite: (product: Product) => Promise<void>;
  onShowToast: (message: string) => void;
}

export function ProductDetailModal({
  product,
  isFavorite,
  favoriteBusy,
  onClose,
  onAddToCart,
  onOrderNow,
  onToggleFavorite,
  onShowToast,
}: ProductDetailModalProps) {
  const { user, profile, isAdmin, loginWithGoogle } = useAuth();
  const [qty, setQty] = useState(1);
  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const [loadingReviews, setLoadingReviews] = useState(false);
  const [ratingInput, setRatingInput] = useState(5);
  const [commentInput, setCommentInput] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  useEffect(() => {
    if (!product) return;
    setQty(1);
    setRatingInput(5);
    setCommentInput('');
    setLoadingReviews(true);

    const reviewsPath = `products/${product.id}/reviews`;
    const q = query(collection(db, 'products', product.id, 'reviews'), limit(25));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ProductReview, 'id'>),
        }));
        list.sort((a, b) => {
          const tA = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          const tB = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          return tB - tA;
        });
        setReviews(list);
        setLoadingReviews(false);
      },
      (error) => {
        setLoadingReviews(false);
        handleFirestoreError(error, OperationType.LIST, reviewsPath);
      },
    );

    return unsubscribe;
  }, [product]);

  const combinedStats = useMemo(() => {
    if (!product) return { rating: '5.0', totalReviews: 0 };
    if (reviews.length === 0) {
      return {
        rating: Number(product.rating || 5).toFixed(1),
        totalReviews: Number(product.reviews || 0),
      };
    }
    const baseCount = Number(product.reviews || 0);
    const baseSum = Number(product.rating || 5) * baseCount;
    const liveSum = reviews.reduce((sum, r) => sum + Number(r.rating || 5), 0);
    const totalReviews = baseCount + reviews.length;
    const avg = totalReviews > 0 ? (baseSum + liveSum) / totalReviews : 5;
    return {
      rating: avg.toFixed(1),
      totalReviews,
    };
  }, [product, reviews]);

  if (!product) return null;

  const handleSubmitReview = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user || !user.email) {
      onShowToast('Masuk dengan Google terlebih dahulu untuk menulis ulasan.');
      await loginWithGoogle();
      return;
    }
    if (!user.emailVerified) {
      onShowToast('Email akun Firebase Anda belum terverifikasi.');
      return;
    }

    const cleanComment = sanitizeText(commentInput, LIMITS.MAX_DESC_LENGTH);
    if (cleanComment.length < 3) {
      onShowToast('Tulis ulasan minimal 3 karakter.');
      return;
    }

    const authorName =
      sanitizeText(
        (profile?.displayName || user.displayName || user.email.split('@')[0] || 'Pelanggan').trim(),
        LIMITS.MAX_NAME_LENGTH,
      ) || 'Pelanggan';

    setSubmittingReview(true);
    try {
      await addDoc(collection(db, 'products', product.id, 'reviews'), {
        productId: product.id,
        authorUid: user.uid,
        authorName,
        rating: Math.max(1, Math.min(5, Math.round(ratingInput))),
        comment: cleanComment,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setCommentInput('');
      setRatingInput(5);
      onShowToast('Ulasan berhasil dikirim.');
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `products/${product.id}/reviews`);
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleDeleteReview = async (reviewId: string) => {
    const path = `products/${product.id}/reviews/${reviewId}`;
    try {
      await deleteDoc(doc(db, 'products', product.id, 'reviews', reviewId));
      onShowToast('Ulasan dihapus.');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#211b1b]/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Detail produk ${product.name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto bg-[#fffdfa] border border-[#e6dbce] shadow-xl flex flex-col">
        <div className="px-6 py-4 border-b border-[#eee6dc] flex items-center justify-between sticky top-0 bg-[#fffdfa] z-10">
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-[0.18em] text-[#b58a55] font-semibold truncate">
              {product.category || 'Fragrance'}
              {product.tag ? ` · ${product.tag}` : ''}
            </p>
            <h2 className="font-serif text-2xl font-semibold text-[#211b1b] truncate">
              {product.name}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-[#645a56] hover:text-[#211b1b] rounded-md cursor-pointer shrink-0"
            aria-label="Tutup detail produk"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-8">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
            <div className="md:col-span-5 aspect-[4/3] md:aspect-square bg-[#efe8df] border border-[#eee6dc] overflow-hidden relative">
              <FragranceArtwork
                name={product.name}
                category={product.category}
                image={product.image}
              />
            </div>

            <div className="md:col-span-7 space-y-5">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-2xl font-bold text-[#211b1b] tabular-nums">
                    {formatRupiah(product.price)}
                  </span>

                  <button
                    type="button"
                    disabled={favoriteBusy}
                    onClick={() => void onToggleFavorite(product)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors cursor-pointer disabled:opacity-50 ${
                      isFavorite
                        ? 'bg-[#713b45] text-white border-[#713b45]'
                        : 'bg-[#faf7f2] text-[#713b45] border-[#e6dbce] hover:bg-[#f3ebe3]'
                    }`}
                  >
                    <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'fill-white' : ''}`} />
                    <span>{isFavorite ? 'Difavoritkan' : 'Favorit'}</span>
                  </button>
                </div>

                <div className="flex items-center gap-2 text-xs text-[#746962] tabular-nums">
                  <Star className="w-3.5 h-3.5 fill-[#b58a55] text-[#b58a55] shrink-0" />
                  <span className="font-semibold text-[#211b1b]">{combinedStats.rating}</span>
                  <span>({combinedStats.totalReviews.toLocaleString('id-ID')} ulasan)</span>
                  <span aria-hidden="true">·</span>
                  <span>Terjual {Number(product.sold || 0).toLocaleString('id-ID')}</span>
                </div>

                <p className="text-sm text-[#5e5552] leading-relaxed pt-1">
                  {product.desc || 'Aroma khas dengan ketahanan dan karakter elegan.'}
                </p>
              </div>

              <div className="bg-[#f7f2ec] border border-[#e6dbce] p-4 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <span className="text-xs font-semibold text-[#5e5552]">Jumlah (Qty)</span>

                  <div className="inline-flex items-center border border-[#e0d5c8] rounded-md bg-white">
                    <button
                      type="button"
                      onClick={() => setQty((prev) => Math.max(1, prev - 1))}
                      className="p-2 text-[#211b1b] hover:bg-[#f3ebe3] cursor-pointer"
                      aria-label="Kurangi jumlah"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-4 text-sm font-semibold tabular-nums min-w-[44px] text-center">
                      {qty}
                    </span>
                    <button
                      type="button"
                      onClick={() => setQty((prev) => Math.min(99, prev + 1))}
                      className="p-2 text-[#211b1b] hover:bg-[#f3ebe3] cursor-pointer"
                      aria-label="Tambah jumlah"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs pt-2 border-t border-[#e0d5c8]">
                  <span className="text-[#645a56]">Subtotal ({qty} item)</span>
                  <span className="text-base font-bold text-[#211b1b] tabular-nums">
                    {formatRupiah(product.price * qty)}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => onAddToCart(product, qty)}
                    className="inline-flex items-center justify-center gap-2 px-4 py-3 bg-[#fffdfa] border border-[#211b1b] text-[#211b1b] hover:bg-[#f3ebe3] text-xs font-semibold rounded-md transition-colors cursor-pointer"
                  >
                    <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                    <span>Tambah ke Keranjang</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onOrderNow(product, qty)}
                    className="inline-flex items-center justify-center gap-2 px-4 py-3 bg-[#211b1b] hover:bg-[#713b45] text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
                  >
                    <span>Pesan Sekarang</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <section className="pt-6 border-t border-[#eee6dc] space-y-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-serif text-xl font-semibold text-[#211b1b] flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[#b58a55]" />
                <span>Ulasan Pelanggan</span>
              </h3>
              <span className="text-xs text-[#746962] tabular-nums">
                {reviews.length} ulasan tertulis
              </span>
            </div>

            <form
              onSubmit={handleSubmitReview}
              className="bg-[#faf7f2] border border-[#e6dbce] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#5e5552]">
                  Beri Penilaian
                </span>
                <div className="flex items-center gap-1" role="group" aria-label="Pilih rating bintang">
                  {[1, 2, 3, 4, 5].map((starValue) => (
                    <button
                      key={starValue}
                      type="button"
                      onClick={() => setRatingInput(starValue)}
                      className="p-1 cursor-pointer"
                      aria-label={`${starValue} bintang`}
                    >
                      <Star
                        className={`w-4 h-4 ${
                          starValue <= ratingInput
                            ? 'fill-[#b58a55] text-[#b58a55]'
                            : 'text-[#cfc4b8]'
                        }`}
                      />
                    </button>
                  ))}
                </div>
              </div>

              <textarea
                rows={2}
                maxLength={LIMITS.MAX_DESC_LENGTH}
                value={commentInput}
                onChange={(e) => setCommentInput(e.target.value)}
                placeholder={
                  user
                    ? 'Bagikan kesan aroma, ketahanan, dan kemasan parfum ini...'
                    : 'Masuk dengan Google untuk menulis ulasan produk ini'
                }
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
              />

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#746962]">
                  {user ? `Mengulas sebagai ${profile?.displayName || user.displayName || user.email}` : 'Login Google diperlukan untuk mengirim ulasan'}
                </span>
                <button
                  type="submit"
                  disabled={submittingReview}
                  className="px-4 py-2 bg-[#713b45] hover:bg-[#5c2f38] text-white text-xs font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-50"
                >
                  {submittingReview ? 'Mengirim...' : user ? 'Kirim Ulasan' : 'Masuk & Ulas'}
                </button>
              </div>
            </form>

            {loadingReviews ? (
              <p className="text-xs text-[#746962]">Memuat ulasan pelanggan...</p>
            ) : reviews.length === 0 ? (
              <p className="text-xs text-[#746962] bg-[#faf7f2] border border-[#eee6dc] p-4">
                Belum ada ulasan tertulis untuk parfum ini. Jadilah yang pertama memberikan ulasan!
              </p>
            ) : (
              <div className="divide-y divide-[#eee6dc]">
                {reviews.map((rev) => {
                  const canDelete = Boolean(user && (rev.authorUid === user.uid || isAdmin));
                  return (
                    <div key={rev.id} className="py-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-xs font-semibold text-[#211b1b] truncate">
                            {rev.authorName}
                          </span>
                          <span className="inline-flex items-center gap-0.5 text-[11px] text-[#b58a55] font-semibold">
                            <Star className="w-3 h-3 fill-[#b58a55]" />
                            {rev.rating}
                          </span>
                        </div>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteReview(rev.id)}
                            className="p-1 text-[#a33] hover:bg-[#f8e9e7] rounded cursor-pointer"
                            aria-label="Hapus ulasan"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-[#5e5552] leading-relaxed">{rev.comment}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
