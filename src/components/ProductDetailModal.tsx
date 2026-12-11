import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Heart,
  ImagePlus,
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
import { db } from '../firebase';
import {
  formatRupiah,
  getProductAudience,
  LIMITS,
  sanitizeText,
  type Product,
  type ProductReview,
} from '../types';
import { FragranceArtwork } from './FragranceArtwork';

const REVIEW_PHOTOS_STORAGE_KEY = 'high_parfums_review_photos_v1';

function readLocalReviewPhotos(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(REVIEW_PHOTOS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function saveLocalReviewPhoto(reviewId: string, photoUrl: string) {
  try {
    const current = readLocalReviewPhotos();
    current[reviewId] = photoUrl;
    window.localStorage.setItem(REVIEW_PHOTOS_STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage quota errors
  }
}

function removeLocalReviewPhoto(reviewId: string) {
  try {
    const current = readLocalReviewPhotos();
    if (reviewId in current) {
      delete current[reviewId];
      window.localStorage.setItem(REVIEW_PHOTOS_STORAGE_KEY, JSON.stringify(current));
    }
  } catch {
    // Ignore storage errors
  }
}

async function compressReviewImage(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Gagal membaca file gambar.'));
      image.src = objectUrl;
    });

    const maxDim = 560;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser tidak mendukung pemrosesan gambar.');
    }
    ctx.drawImage(img, 0, 0, width, height);

    let dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    if (dataUrl.length > 130000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.5);
    }
    if (dataUrl.length > LIMITS.MAX_REVIEW_PHOTO_LENGTH) {
      throw new Error('Ukuran gambar terlalu besar setelah dikompresi. Pilih gambar lain.');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function isValidReviewPhotoUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  return (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  );
}

interface ProductDetailModalProps {
  product: Product | null;
  stock: number;
  isFavorite: boolean;
  favoriteBusy: boolean;
  onClose: () => void;
  onAddToCart: (product: Product, quantity: number) => void;
  onOrderNow: (product: Product, quantity: number) => void;
  onToggleFavorite: (product: Product) => Promise<void> | void;
  onShowToast: (message: string) => void;
}

export function ProductDetailModal({
  product,
  stock,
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
  const [photoInput, setPhotoInput] = useState('');
  const [photoUrlDraft, setPhotoUrlDraft] = useState('');
  const [showPhotoUrlInput, setShowPhotoUrlInput] = useState(false);
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const [submittingReview, setSubmittingReview] = useState(false);
  const [localReviewPhotos, setLocalReviewPhotos] = useState<Record<string, string>>(() =>
    readLocalReviewPhotos(),
  );
  const [lightboxPhoto, setLightboxPhoto] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!product) return;
    setQty(1);
    setRatingInput(5);
    setCommentInput('');
    setPhotoInput('');
    setPhotoUrlDraft('');
    setShowPhotoUrlInput(false);
    setLightboxPhoto(null);
    setLoadingReviews(true);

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
        console.warn('Gagal memuat ulasan produk:', error);
      },
    );

    return unsubscribe;
  }, [product]);

  useEffect(() => {
    if (stock > 0 && qty > stock) {
      setQty(stock);
    }
  }, [stock, qty]);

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

  const audience = getProductAudience(product);
  const isOutOfStock = stock <= 0;
  const maxOrderQty = Math.max(1, stock);

  const handlePhotoFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onShowToast('Pilih file gambar (JPG, PNG, atau WebP).');
      return;
    }

    setProcessingPhoto(true);
    try {
      const compressed = await compressReviewImage(file);
      setPhotoInput(compressed);
      setPhotoUrlDraft('');
      setShowPhotoUrlInput(false);
      onShowToast('Foto ulasan siap dilampirkan.');
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Gagal memproses foto ulasan.';
      onShowToast(msg);
    } finally {
      setProcessingPhoto(false);
    }
  };

  const handleApplyPhotoUrl = () => {
    const trimmed = sanitizeText(photoUrlDraft, LIMITS.MAX_REVIEW_PHOTO_LENGTH);
    if (!trimmed) return;
    if (!isValidReviewPhotoUrl(trimmed)) {
      onShowToast('Gunakan URL gambar berawalan https:// atau http://.');
      return;
    }
    setPhotoInput(trimmed);
    setShowPhotoUrlInput(false);
    onShowToast('URL foto ulasan diterapkan.');
  };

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

    const pendingPhoto = photoInput || (showPhotoUrlInput ? photoUrlDraft.trim() : '');
    const cleanPhoto = pendingPhoto
      ? sanitizeText(pendingPhoto, LIMITS.MAX_REVIEW_PHOTO_LENGTH)
      : '';
    if (cleanPhoto && !isValidReviewPhotoUrl(cleanPhoto)) {
      onShowToast('Format URL foto ulasan tidak valid.');
      return;
    }

    const authorName =
      sanitizeText(
        (profile?.displayName || user.displayName || user.email.split('@')[0] || 'Pelanggan').trim(),
        LIMITS.MAX_NAME_LENGTH,
      ) || 'Pelanggan';

    const basePayload = {
      productId: product.id,
      authorUid: user.uid,
      authorName,
      rating: Math.max(1, Math.min(5, Math.round(ratingInput))),
      comment: cleanComment,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    setSubmittingReview(true);
    try {
      try {
        const docRef = await addDoc(
          collection(db, 'products', product.id, 'reviews'),
          cleanPhoto ? { ...basePayload, photoUrl: cleanPhoto } : basePayload,
        );
        if (cleanPhoto) {
          saveLocalReviewPhoto(docRef.id, cleanPhoto);
          setLocalReviewPhotos((prev) => ({ ...prev, [docRef.id]: cleanPhoto }));
        }
      } catch (firstErr) {
        if (cleanPhoto) {
          // Fallback if live Firestore rules haven't deployed the optional photoUrl field yet
          const fallbackRef = await addDoc(
            collection(db, 'products', product.id, 'reviews'),
            basePayload,
          );
          saveLocalReviewPhoto(fallbackRef.id, cleanPhoto);
          setLocalReviewPhotos((prev) => ({ ...prev, [fallbackRef.id]: cleanPhoto }));
        } else {
          throw firstErr;
        }
      }

      setCommentInput('');
      setPhotoInput('');
      setPhotoUrlDraft('');
      setShowPhotoUrlInput(false);
      setRatingInput(5);
      onShowToast(cleanPhoto ? 'Ulasan & foto berhasil dikirim.' : 'Ulasan berhasil dikirim.');
    } catch (error) {
      console.error('Gagal mengirim ulasan:', error);
      onShowToast('Gagal mengirim ulasan. Silakan coba beberapa saat lagi.');
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleDeleteReview = async (reviewId: string) => {
    try {
      await deleteDoc(doc(db, 'products', product.id, 'reviews', reviewId));
      removeLocalReviewPhoto(reviewId);
      setLocalReviewPhotos((prev) => {
        const copy = { ...prev };
        delete copy[reviewId];
        return copy;
      });
      onShowToast('Ulasan dihapus.');
    } catch (error) {
      console.error('Gagal menghapus ulasan:', error);
      onShowToast('Gagal menghapus ulasan.');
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
              {audience} · {product.category || 'Fragrance'}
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
              <div className={`w-full h-full ${isOutOfStock ? 'opacity-70' : ''}`}>
                <FragranceArtwork
                  name={product.name}
                  category={product.category}
                  image={product.image}
                />
              </div>
              {isOutOfStock && (
                <span className="absolute top-3 left-3 px-3 py-1 bg-[#211b1b]/90 text-white text-[11px] font-semibold uppercase tracking-[0.16em]">
                  Stok Habis
                </span>
              )}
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

                <div className="flex flex-wrap items-center gap-2 text-xs text-[#746962] tabular-nums">
                  <Star className="w-3.5 h-3.5 fill-[#b58a55] text-[#b58a55] shrink-0" />
                  <span className="font-semibold text-[#211b1b]">{combinedStats.rating}</span>
                  <span>({combinedStats.totalReviews.toLocaleString('id-ID')} ulasan)</span>
                  <span aria-hidden="true">·</span>
                  <span>Terjual {Number(product.sold || 0).toLocaleString('id-ID')}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`font-semibold ${
                      isOutOfStock
                        ? 'text-[#a33]'
                        : stock <= 5
                          ? 'text-[#b45309]'
                          : 'text-[#426b58]'
                    }`}
                  >
                    {isOutOfStock ? 'Stok Habis (0)' : `Stok tersedia: ${stock}`}
                  </span>
                </div>

                <p className="text-sm text-[#5e5552] leading-relaxed pt-1">
                  {product.desc || 'Aroma khas dengan ketahanan dan karakter elegan.'}
                </p>
              </div>

              <div className="bg-[#f7f2ec] border border-[#e6dbce] p-4 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <span className="text-xs font-semibold text-[#5e5552]">
                    Jumlah (Qty) {isOutOfStock ? '· Stok 0' : `· Maks. ${stock}`}
                  </span>

                  <div className="inline-flex items-center border border-[#e0d5c8] rounded-md bg-white">
                    <button
                      type="button"
                      disabled={isOutOfStock || qty <= 1}
                      onClick={() => setQty((prev) => Math.max(1, prev - 1))}
                      className="p-2 text-[#211b1b] hover:bg-[#f3ebe3] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      aria-label="Kurangi jumlah"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-4 text-sm font-semibold tabular-nums min-w-[44px] text-center">
                      {isOutOfStock ? 0 : qty}
                    </span>
                    <button
                      type="button"
                      disabled={isOutOfStock || qty >= maxOrderQty}
                      onClick={() => setQty((prev) => Math.min(maxOrderQty, prev + 1))}
                      className="p-2 text-[#211b1b] hover:bg-[#f3ebe3] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      aria-label="Tambah jumlah"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs pt-2 border-t border-[#e0d5c8]">
                  <span className="text-[#645a56]">
                    Subtotal ({isOutOfStock ? 0 : qty} item)
                  </span>
                  <span className="text-base font-bold text-[#211b1b] tabular-nums">
                    {formatRupiah(isOutOfStock ? 0 : product.price * qty)}
                  </span>
                </div>

                {isOutOfStock ? (
                  <div className="bg-[#fdeceb] border border-[#f2c6c2] px-4 py-3 text-xs text-[#8d2f2f] font-medium text-center">
                    Stok produk sedang kosong (0) sehingga tidak dapat dipesan saat ini.
                  </div>
                ) : null}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={isOutOfStock}
                    onClick={() => onAddToCart(product, qty)}
                    className="inline-flex items-center justify-center gap-2 px-4 py-3 bg-[#fffdfa] border border-[#211b1b] text-[#211b1b] hover:bg-[#f3ebe3] text-xs font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                    <span>{isOutOfStock ? 'Stok Habis' : 'Tambah ke Keranjang'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isOutOfStock}
                    onClick={() => onOrderNow(product, qty)}
                    className="inline-flex items-center justify-center gap-2 px-4 py-3 bg-[#211b1b] hover:bg-[#713b45] text-white text-xs font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <span>{isOutOfStock ? 'Tidak Dapat Dipesan' : 'Pesan Sekarang'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <section className="pt-6 border-t border-[#eee6dc] space-y-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-serif text-xl font-semibold text-[#211b1b] flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[#b58a55]" />
                <span>Ulasan & Foto Pelanggan</span>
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

              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={(e) => void handlePhotoFileChange(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={processingPhoto}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-[#e0d5c8] hover:bg-[#f3ebe3] text-[#211b1b] text-xs font-semibold rounded-md cursor-pointer disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5 text-[#713b45]" />
                    <span>{processingPhoto ? 'Memproses foto...' : 'Unggah Foto Ulasan'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowPhotoUrlInput((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-[#e0d5c8] hover:bg-[#f3ebe3] text-[#5e5552] text-xs font-medium rounded-md cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    <span>Atau URL Foto</span>
                  </button>
                </div>

                {showPhotoUrlInput && (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="url"
                      value={photoUrlDraft}
                      onChange={(e) => setPhotoUrlDraft(e.target.value)}
                      placeholder="https://contoh.com/foto-parfum.jpg"
                      className="flex-1 px-3 py-2 text-xs bg-white border border-[#e6dbce] rounded-md focus:outline-none focus:border-[#b58a55]"
                    />
                    <button
                      type="button"
                      onClick={handleApplyPhotoUrl}
                      className="px-3.5 py-2 bg-[#211b1b] text-white text-xs font-semibold rounded-md cursor-pointer"
                    >
                      Pasang URL
                    </button>
                  </div>
                )}

                {photoInput && (
                  <div className="flex items-center gap-3 bg-white border border-[#e6dbce] p-2.5 rounded-md w-fit">
                    <img
                      src={photoInput}
                      alt="Pratinjau foto ulasan"
                      className="w-16 h-16 object-cover rounded border border-[#eee6dc]"
                    />
                    <div className="space-y-1">
                      <p className="text-[11px] font-semibold text-[#211b1b]">
                        Foto ulasan terlampir
                      </p>
                      <button
                        type="button"
                        onClick={() => setPhotoInput('')}
                        className="inline-flex items-center gap-1 text-[11px] text-[#a33] font-semibold hover:underline cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                        <span>Hapus foto</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-[#746962]">
                  {user
                    ? `Mengulas sebagai ${profile?.displayName || user.displayName || user.email}`
                    : 'Login Google diperlukan untuk mengirim ulasan'}
                </span>
                <button
                  type="submit"
                  disabled={submittingReview || processingPhoto}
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
                  const reviewPhoto = rev.photoUrl || localReviewPhotos[rev.id] || '';
                  return (
                    <div key={rev.id} className="py-3.5 space-y-2">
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
                      {reviewPhoto && (
                        <button
                          type="button"
                          onClick={() => setLightboxPhoto(reviewPhoto)}
                          className="block rounded border border-[#e6dbce] overflow-hidden hover:opacity-90 transition-opacity cursor-pointer"
                          aria-label={`Perbesar foto ulasan dari ${rev.authorName}`}
                        >
                          <img
                            src={reviewPhoto}
                            alt={`Foto ulasan ${rev.authorName}`}
                            className="w-24 h-24 object-cover"
                          />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {lightboxPhoto && (
        <div
          className="fixed inset-0 z-[60] bg-[#211b1b]/85 flex items-center justify-center p-4"
          onClick={() => setLightboxPhoto(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Pratinjau foto ulasan"
        >
          <div className="relative max-w-xl w-full bg-[#fffdfa] p-2 rounded-md border border-[#e6dbce]">
            <button
              type="button"
              onClick={() => setLightboxPhoto(null)}
              className="absolute top-3 right-3 w-8 h-8 rounded-full bg-[#211b1b]/80 text-white flex items-center justify-center cursor-pointer"
              aria-label="Tutup pratinjau foto"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={lightboxPhoto}
              alt="Foto ulasan pelanggan"
              className="w-full max-h-[75vh] object-contain rounded"
            />
          </div>
        </div>
      )}
    </div>
  );
}
