import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Search, X } from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { AccountDrawer } from './components/AccountDrawer';
import { AdminPanel } from './components/AdminPanel';
import { CartCheckoutDrawer, type CartEntry } from './components/CartCheckoutDrawer';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Navbar } from './components/Navbar';
import { ProductCard } from './components/ProductCard';
import { ProductDetailModal } from './components/ProductDetailModal';
import { AuthProvider, useAuth } from './context/AuthContext';
import { HERO_IMAGE_PATH, STARTER_PRODUCTS } from './data/starterProducts';
import { db } from './firebase';
import {
  getProductStock,
  LIMITS,
  matchesCategoryFilter,
  sanitizeText,
  type OrderItem,
  type Product,
  type SortOption,
} from './types';

const CATEGORY_FILTERS = [
  'Semua',
  'Pria',
  'Wanita',
  'Floral',
  'Woody',
  'Fresh',
  'Oriental',
  'Favorit',
] as const;

const FAVORITES_STORAGE_KEY = 'high_parfums_favorites_v1';
const STOCK_STORAGE_KEY = 'high_parfums_stock_v1';

function readStoredFavorites(): Set<string> {
  try {
    const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? new Set(parsed.filter((id): id is string => typeof id === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

function writeStoredFavorites(ids: Set<string>) {
  try {
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // Ignore storage quota errors
  }
}

function readStoredStockOverrides(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(STOCK_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, number> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val === 'number' && Number.isFinite(val)) {
        out[key] = Math.max(0, Math.floor(val));
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeStoredStockOverrides(map: Record<string, number>) {
  try {
    window.localStorage.setItem(STOCK_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function Storefront() {
  const { user, profile, authReady, isAdmin, authLoading, authError, loginWithGoogle, clearAuthError } =
    useAuth();

  const [firestoreProducts, setFirestoreProducts] = useState<Product[]>([]);
  const [productsLoaded, setProductsLoaded] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<(typeof CATEGORY_FILTERS)[number]>('Semua');
  const [sortOption, setSortOption] = useState<SortOption>('default');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [cartOpen, setCartOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(() => readStoredFavorites());
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [stockOverrides, setStockOverrides] = useState<Record<string, number>>(() =>
    readStoredStockOverrides(),
  );
  const [showPromoBanner, setShowPromoBanner] = useState(true);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const toastTimerRef = useRef<number | null>(null);
  const autoSeededRef = useRef(false);
  const syncedFavoritesUidRef = useRef<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 3000);
  }, []);

  useEffect(() => {
    if (authError) {
      showToast(authError);
      clearAuthError();
    }
  }, [authError, clearAuthError, showToast]);

  useEffect(() => {
    const q = query(collection(db, 'products'), limit(50));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Product, 'id'>),
        }));
        setFirestoreProducts(items);
        setProductsLoaded(true);

        if (snapshot.empty && isAdmin && !autoSeededRef.current) {
          autoSeededRef.current = true;
          const seedBatch = async (includeStock: boolean) => {
            const batch = writeBatch(db);
            STARTER_PRODUCTS.forEach((item) => {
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
                doc(db, 'products', item.id),
                includeStock
                  ? { ...baseDoc, stock: Math.max(0, Math.floor(item.stock ?? 15)) }
                  : baseDoc,
              );
            });
            await batch.commit();
          };
          void seedBatch(true).catch(() =>
            seedBatch(false).catch((err) => {
              console.warn('Auto-seed produk gagal:', err);
            }),
          );
        }
      },
      (error) => {
        setProductsLoaded(true);
        console.warn('Gagal memuat katalog Firestore, menggunakan katalog bawaan:', error);
      },
    );

    return unsubscribe;
  }, [isAdmin]);

  useEffect(() => {
    if (!authReady || !user) {
      syncedFavoritesUidRef.current = null;
      return;
    }

    const q = query(
      collection(db, 'users', user.uid, 'favorites'),
      where('userId', '==', user.uid),
      limit(50),
    );
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        if (syncedFavoritesUidRef.current === user.uid) return;
        syncedFavoritesUidRef.current = user.uid;
        if (!snapshot.empty) {
          setFavoriteIds((prev) => {
            const next = new Set(prev);
            snapshot.docs.forEach((d) => next.add(d.id));
            writeStoredFavorites(next);
            return next;
          });
        }
      },
      (error) => {
        console.warn('Sinkronisasi favorit Firestore dilewati:', error);
      },
    );

    return unsubscribe;
  }, [authReady, user]);

  const catalogProducts: Product[] = useMemo(() => {
    if (firestoreProducts.length > 0) return firestoreProducts;
    if (!productsLoaded) return STARTER_PRODUCTS;
    return isAdmin ? [] : STARTER_PRODUCTS;
  }, [firestoreProducts, productsLoaded, isAdmin]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = catalogProducts.filter((p) => {
      const matchesSearch =
        !q ||
        `${p.name} ${p.category} ${p.desc}`.toLowerCase().includes(q);
      const matchesCategory =
        categoryFilter === 'Favorit'
          ? favoriteIds.has(p.id)
          : matchesCategoryFilter(p, categoryFilter);
      return matchesSearch && matchesCategory;
    });

    if (sortOption === 'sold') {
      return [...list].sort((a, b) => (b.sold || 0) - (a.sold || 0));
    }
    if (sortOption === 'rating') {
      return [...list].sort((a, b) => (b.rating || 0) - (a.rating || 0));
    }
    if (sortOption === 'price-low') {
      return [...list].sort((a, b) => a.price - b.price);
    }
    if (sortOption === 'price-high') {
      return [...list].sort((a, b) => b.price - a.price);
    }
    return list;
  }, [catalogProducts, searchQuery, categoryFilter, sortOption, favoriteIds]);

  const cartEntries: CartEntry[] = useMemo(() => {
    return catalogProducts
      .filter((p) => (cart[p.id] ?? 0) > 0)
      .map((p) => ({ product: p, quantity: cart[p.id] }));
  }, [catalogProducts, cart]);

  const cartCount = useMemo(
    () => Object.values(cart).reduce((sum, qty) => sum + qty, 0),
    [cart],
  );

  const handleUpdateStockOverride = useCallback((productId: string, nextStock: number) => {
    const clean = Math.max(0, Math.floor(nextStock));
    setStockOverrides((prev) => {
      const next = { ...prev, [productId]: clean };
      writeStoredStockOverrides(next);
      return next;
    });
  }, []);

  const handleSelectNavbarCategory = useCallback(
    (category: 'Semua' | 'Pria' | 'Wanita') => {
      setCategoryFilter(category);
      const el = document.getElementById('produk');
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [],
  );

  const handleAddToCart = (product: Product, quantity = 1) => {
    const availableStock = getProductStock(product, stockOverrides);
    if (availableStock <= 0) {
      showToast(`Maaf, stok ${product.name} sedang habis (0) sehingga tidak dapat dipesan.`);
      return;
    }

    const currentQty = cart[product.id] ?? 0;
    if (currentQty >= availableStock) {
      showToast(`Jumlah di keranjang sudah mencapai batas stok (${availableStock} botol).`);
      return;
    }

    const safeQty = Math.max(1, Math.min(availableStock, Math.floor(quantity)));
    const nextQty = Math.min(availableStock, currentQty + safeQty);
    setCart((prev) => ({
      ...prev,
      [product.id]: nextQty,
    }));
    showToast(`${product.name} (${nextQty - currentQty}) ditambahkan ke keranjang belanja.`);
  };

  const handleOrderNow = (product: Product, quantity = 1) => {
    const availableStock = getProductStock(product, stockOverrides);
    if (availableStock <= 0) {
      showToast(`Maaf, stok ${product.name} sedang habis (0) sehingga tidak dapat dipesan.`);
      return;
    }

    const currentQty = cart[product.id] ?? 0;
    const safeQty = Math.max(1, Math.min(availableStock, Math.floor(quantity)));
    const nextQty = Math.min(availableStock, currentQty + safeQty);
    setCart((prev) => ({
      ...prev,
      [product.id]: nextQty,
    }));
    setSelectedProduct(null);
    setCartOpen(true);
  };

  const handleToggleFavorite = async (product: Product) => {
    const alreadyFavorited = favoriteIds.has(product.id);
    const nextFavorites = new Set(favoriteIds);
    if (alreadyFavorited) {
      nextFavorites.delete(product.id);
    } else {
      nextFavorites.add(product.id);
    }
    setFavoriteIds(nextFavorites);
    writeStoredFavorites(nextFavorites);
    showToast(
      alreadyFavorited
        ? `${product.name} dihapus dari favorit.`
        : `${product.name} ditambahkan ke favorit.`,
    );

    if (!user || !user.emailVerified) {
      return;
    }

    setFavoriteBusy(true);
    try {
      const favRef = doc(db, 'users', user.uid, 'favorites', product.id);
      if (alreadyFavorited) {
        await deleteDoc(favRef);
      } else {
        await setDoc(favRef, {
          userId: user.uid,
          productId: product.id,
          createdAt: serverTimestamp(),
        });
      }
    } catch (error) {
      console.warn('Gagal menyinkronkan favorit ke Firestore:', error);
    } finally {
      setFavoriteBusy(false);
    }
  };

  const handleUpdateQty = (productId: string, delta: number) => {
    const product = catalogProducts.find((p) => p.id === productId);
    const availableStock = product ? getProductStock(product, stockOverrides) : 99;

    setCart((prev) => {
      const nextQty = (prev[productId] ?? 0) + delta;
      if (nextQty <= 0) {
        const copy = { ...prev };
        delete copy[productId];
        return copy;
      }
      if (delta > 0 && nextQty > availableStock) {
        showToast(`Stok tersisa hanya ${availableStock} botol.`);
        return { ...prev, [productId]: Math.max(1, availableStock) };
      }
      return { ...prev, [productId]: nextQty };
    });
  };

  const handleRemoveItem = (productId: string) => {
    setCart((prev) => {
      const copy = { ...prev };
      delete copy[productId];
      return copy;
    });
  };

  const handleOrderSuccess = (_orderId: string, orderedItems: OrderItem[]) => {
    setCart({});
    setStockOverrides((prev) => {
      const next = { ...prev };
      orderedItems.forEach((item) => {
        const product = catalogProducts.find((p) => p.id === item.productId);
        const currentStock = product
          ? getProductStock(product, prev)
          : prev[item.productId] ?? 15;
        const updatedStock = Math.max(0, currentStock - Math.max(1, item.quantity));
        next[item.productId] = updatedStock;

        if (isAdmin && firestoreProducts.some((fp) => fp.id === item.productId)) {
          void updateDoc(doc(db, 'products', item.productId), {
            stock: updatedStock,
            sold: Math.floor((product?.sold ?? 0) + item.quantity),
            updatedAt: serverTimestamp(),
          }).catch(() => {
            // Firestore stock update is best-effort
          });
        }
      });
      writeStoredStockOverrides(next);
      return next;
    });
  };

  const displayName =
    profile?.displayName ||
    user?.displayName ||
    user?.email?.split('@')[0] ||
    'Akun Saya';

  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#faf7f2] text-[#211b1b]">
      {showPromoBanner && (
        <div className="bg-[#211b1b] text-[#f7eee5] px-4 py-2 text-[11px] tracking-[0.16em] uppercase flex items-center justify-center relative">
          <span className="text-center truncate pr-6">
            Complimentary delivery untuk pembelian tertentu · Discover your signature scent
          </span>
          <button
            type="button"
            onClick={() => setShowPromoBanner(false)}
            className="absolute right-3 p-1 text-[#d9b98f] hover:text-white cursor-pointer"
            aria-label="Tutup pengumuman"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <Navbar
        user={user}
        displayName={displayName}
        isAdmin={isAdmin}
        cartCount={cartCount}
        authLoading={authLoading}
        onLogin={() => void loginWithGoogle()}
        onOpenAccount={() => setAccountOpen(true)}
        onOpenCart={() => setCartOpen(true)}
        onSelectCategory={handleSelectNavbarCategory}
      />

      <div className="max-w-[1200px] w-full mx-auto px-4 sm:px-6 pt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#645a56]">
        {!authReady ? (
          <span>Memeriksa sesi Firebase Authentication...</span>
        ) : user ? (
          <div className="flex flex-wrap items-center gap-2">
            <span>
              Login Firebase sebagai{' '}
              <strong className="text-[#211b1b]">{displayName}</strong> ({user.email})
              {isAdmin ? ' · Admin' : ''}
            </span>
          </div>
        ) : (
          <span>
            Masuk dengan Google (Firebase Auth) untuk menyimpan profil pengiriman dan riwayat pesanan.
          </span>
        )}
        <button
          type="button"
          onClick={() => (user ? setAccountOpen(true) : void loginWithGoogle())}
          className="font-semibold text-[#713b45] hover:underline cursor-pointer"
        >
          {user ? 'Lihat Profil & Pesanan' : 'Masuk Sekarang'}
        </button>
      </div>

      <section className="max-w-[1200px] w-full mx-auto px-4 sm:px-6 mt-5">
        <div className="rounded-md overflow-hidden bg-gradient-to-r from-[#21191b] via-[#342427] to-[#563d3c] text-white grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-6 p-8 sm:p-12 lg:p-16 flex flex-col justify-center">
            <p className="text-[11px] uppercase tracking-[0.26em] text-[#d9b98f] font-semibold">
              The Art of Fragrance
            </p>
            <h1 className="font-serif text-4xl sm:text-5xl lg:text-[62px] leading-[1.06] mt-4 text-balance font-normal">
              Wangi yang bercerita tentangmu.
            </h1>
            <p className="text-sm text-[#e1d5d0] leading-relaxed mt-5 max-w-md">
              Temukan aroma istimewa untuk setiap suasana. Koleksi parfum elegan untuk pria dan wanita dengan karakter yang tak mudah dilupakan.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <a
                href="#produk"
                className="inline-flex items-center gap-2 px-6 py-3.5 bg-[#d4b184] hover:bg-[#dfc19a] text-[#241d1b] text-xs font-bold tracking-wider uppercase rounded-md transition-colors whitespace-nowrap"
              >
                <span>Jelajahi Koleksi</span>
                <ArrowUpRight className="w-4 h-4" />
              </a>
              <button
                type="button"
                onClick={() => handleSelectNavbarCategory('Pria')}
                className="px-4 py-3.5 border border-[#d4b184]/40 hover:bg-white/10 text-[#f7eee5] text-xs font-semibold tracking-wider uppercase rounded-md transition-colors cursor-pointer"
              >
                Pria
              </button>
              <button
                type="button"
                onClick={() => handleSelectNavbarCategory('Wanita')}
                className="px-4 py-3.5 border border-[#d4b184]/40 hover:bg-white/10 text-[#f7eee5] text-xs font-semibold tracking-wider uppercase rounded-md transition-colors cursor-pointer"
              >
                Wanita
              </button>
            </div>
          </div>

          <div className="lg:col-span-6 min-h-[260px] lg:min-h-[430px] relative bg-[#2b1f21]">
            {!heroImgFailed ? (
              <img
                src={HERO_IMAGE_PATH}
                alt="Botol parfum mewah High Parfums"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center p-10 bg-gradient-to-br from-[#2d2022] to-[#4a3434]">
                <span className="font-serif text-3xl text-[#d9b98f] tracking-widest">
                  HIGH PARFUMS
                </span>
              </div>
            )}
          </div>
        </div>
      </section>

      <main className="max-w-[1200px] w-full mx-auto px-4 sm:px-6 pb-20 flex-1">
        <section
          id="tentang"
          className="grid grid-cols-1 md:grid-cols-3 gap-px bg-[#eee6dc] border border-[#eee6dc] mt-7 mb-14"
        >
          <div className="bg-[#fffdfa] p-6 text-center">
            <h2 className="font-serif text-xl font-semibold text-[#211b1b]">Aroma Pilihan</h2>
            <p className="text-xs text-[#746962] mt-1">
              Koleksi terkurasi untuk pria dan wanita pada aktivitas harian maupun malam
            </p>
          </div>
          <div className="bg-[#fffdfa] p-6 text-center">
            <h2 className="font-serif text-xl font-semibold text-[#211b1b]">Packaging Aman</h2>
            <p className="text-xs text-[#746962] mt-1">
              Dikemas rapi dengan pelindung botol sebelum dikirim
            </p>
          </div>
          <div className="bg-[#fffdfa] p-6 text-center">
            <h2 className="font-serif text-xl font-semibold text-[#211b1b]">Akun Terhubung</h2>
            <p className="text-xs text-[#746962] mt-1">
              Login Google via Firebase Auth dengan riwayat pesanan otomatis
            </p>
          </div>
        </section>

        <section id="produk" className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <p className="text-[11px] uppercase tracking-[0.22em] text-[#b58a55] font-semibold">
                Our Collection
              </p>
              <h2 className="font-serif text-3xl sm:text-4xl text-[#211b1b] mt-1">
                Temukan aroma favoritmu
              </h2>
            </div>
            <p className="text-xs text-[#746962] tabular-nums">
              {filteredProducts.length} produk ditampilkan
            </p>
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-2 border-b border-[#eee6dc]">
            <div className="flex flex-wrap items-center gap-1.5">
              {CATEGORY_FILTERS.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    categoryFilter === cat
                      ? 'bg-[#211b1b] text-white'
                      : 'bg-[#fffdfa] text-[#5e5552] border border-[#eee6dc] hover:text-[#211b1b]'
                  }`}
                >
                  {cat === 'Favorit' && favoriteIds.size > 0
                    ? `Favorit (${favoriteIds.size})`
                    : cat}
                </button>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#827878] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari nama parfum..."
                  className="w-full sm:w-56 pl-9 pr-3 py-2 text-xs bg-[#fffdfa] border border-[#eee6dc] rounded-md focus:outline-none focus:border-[#b58a55]"
                />
              </div>

              <select
                value={sortOption}
                onChange={(e) => setSortOption(e.target.value as SortOption)}
                aria-label="Urutkan produk"
                className="px-3.5 py-2 text-xs bg-[#fffdfa] border border-[#eee6dc] rounded-md text-[#5e5552] focus:outline-none focus:border-[#b58a55]"
              >
                <option value="default">Urutkan produk</option>
                <option value="sold">Paling banyak terjual</option>
                <option value="rating">Rating tertinggi</option>
                <option value="price-low">Harga terendah</option>
                <option value="price-high">Harga tertinggi</option>
              </select>
            </div>
          </div>

          {filteredProducts.length === 0 ? (
            <div className="bg-[#fffdfa] border border-[#eee6dc] p-10 text-center space-y-2">
              <p className="font-serif text-2xl text-[#211b1b]">
                {categoryFilter === 'Favorit'
                  ? 'Belum ada parfum favorit'
                  : 'Produk tidak ditemukan'}
              </p>
              <p className="text-xs text-[#746962]">
                {categoryFilter === 'Favorit'
                  ? 'Klik ikon hati pada kartu parfum atau halaman detail untuk menyimpannya di sini.'
                  : 'Coba ubah kata kunci pencarian atau pilih kategori aroma lain.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredProducts.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  stock={getProductStock(product, stockOverrides)}
                  isFavorite={favoriteIds.has(product.id)}
                  onSelectProduct={setSelectedProduct}
                  onToggleFavorite={(item) => void handleToggleFavorite(item)}
                />
              ))}
            </div>
          )}
        </section>

        <AdminPanel
          products={firestoreProducts}
          stockMap={stockOverrides}
          onUpdateStock={handleUpdateStockOverride}
          onShowToast={showToast}
        />
      </main>

      <footer className="bg-[#211b1b] text-[#e9ddd2] py-10 px-6 text-center">
        <div className="max-w-[1200px] mx-auto space-y-2">
          <p className="font-serif text-2xl font-bold tracking-[0.14em]">
            High Parfums
          </p>
          <p className="text-xs text-[#b6a8a0]">
            Find a scent that feels like you. © 2026 High Parfums
          </p>
        </div>
      </footer>

      <ProductDetailModal
        product={selectedProduct}
        stock={selectedProduct ? getProductStock(selectedProduct, stockOverrides) : 0}
        isFavorite={selectedProduct ? favoriteIds.has(selectedProduct.id) : false}
        favoriteBusy={favoriteBusy}
        onClose={() => setSelectedProduct(null)}
        onAddToCart={handleAddToCart}
        onOrderNow={handleOrderNow}
        onToggleFavorite={handleToggleFavorite}
        onShowToast={showToast}
      />

      <CartCheckoutDrawer
        open={cartOpen}
        items={cartEntries}
        stockMap={stockOverrides}
        onClose={() => setCartOpen(false)}
        onUpdateQty={handleUpdateQty}
        onRemoveItem={handleRemoveItem}
        onOrderSuccess={handleOrderSuccess}
        onShowToast={showToast}
      />

      <AccountDrawer
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        onShowToast={showToast}
      />

      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-[#211b1b] text-white px-5 py-2.5 rounded-md text-xs font-medium shadow-lg max-w-[90vw] text-center"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <Storefront />
      </AuthProvider>
    </ErrorBoundary>
  );
}
