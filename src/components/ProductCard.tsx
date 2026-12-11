import { Heart, Star } from 'lucide-react';
import { formatRupiah, getProductAudience, type Product } from '../types';
import { FragranceArtwork } from './FragranceArtwork';

interface ProductCardProps {
  product: Product;
  stock: number;
  isFavorite?: boolean;
  onSelectProduct: (product: Product) => void;
  onToggleFavorite: (product: Product) => void;
}

export function ProductCard({
  product,
  stock,
  isFavorite = false,
  onSelectProduct,
  onToggleFavorite,
}: ProductCardProps) {
  const ratingValue = Number(product.rating || 5).toFixed(1);
  const reviewsCount = Number(product.reviews || 0).toLocaleString('id-ID');
  const soldCount = Number(product.sold || 0).toLocaleString('id-ID');
  const audience = getProductAudience(product);
  const isOutOfStock = stock <= 0;

  return (
    <article className="group bg-[#fffdfa] border border-[#eee6dc] flex flex-col transition-transform duration-200 hover:-translate-y-0.5 hover:shadow-md">
      <div className="aspect-[4/3] bg-[#efe8df] overflow-hidden relative w-full">
        <button
          type="button"
          onClick={() => onSelectProduct(product)}
          className={`w-full h-full block text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#713b45] ${
            isOutOfStock ? 'opacity-70' : ''
          }`}
          aria-label={`Lihat detail dan pesan ${product.name}`}
        >
          <FragranceArtwork
            name={product.name}
            category={product.category}
            image={product.image}
          />
        </button>

        <span className="absolute top-3 left-3 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] bg-[#fffdfa]/92 text-[#211b1b] border border-[#e6dbce] pointer-events-none">
          {isOutOfStock ? 'Stok Habis' : audience}
        </span>

        <button
          type="button"
          onClick={() => onToggleFavorite(product)}
          className={`absolute top-3 right-3 w-8 h-8 rounded-full border flex items-center justify-center shadow-sm transition-colors cursor-pointer ${
            isFavorite
              ? 'bg-[#713b45] border-[#713b45] text-white'
              : 'bg-[#fffdfa]/92 border-[#e6dbce] text-[#713b45] hover:bg-[#f3ebe3]'
          }`}
          aria-label={isFavorite ? `Hapus ${product.name} dari favorit` : `Simpan ${product.name} ke favorit`}
          aria-pressed={isFavorite}
        >
          <Heart className={`w-4 h-4 ${isFavorite ? 'fill-white' : ''}`} />
        </button>
      </div>

      <div className="p-5 flex-1 flex flex-col">
        <div className="flex items-center justify-between gap-2 text-[11px] uppercase tracking-[0.14em] text-[#827878] font-medium">
          <span className="text-[#b58a55] font-semibold truncate">
            {product.category || 'Fragrance'}
            {product.tag ? ` · ${product.tag}` : ''}
          </span>
          <span
            className={`shrink-0 font-semibold ${
              isOutOfStock
                ? 'text-[#a33]'
                : stock <= 5
                  ? 'text-[#b45309]'
                  : 'text-[#426b58]'
            }`}
          >
            {isOutOfStock ? 'Stok: 0' : `Stok: ${stock}`}
          </span>
        </div>

        <h3 className="mt-2">
          <button
            type="button"
            onClick={() => onSelectProduct(product)}
            className="font-serif text-[22px] leading-snug text-[#211b1b] hover:text-[#713b45] font-semibold text-left transition-colors cursor-pointer focus:outline-none focus-visible:underline"
          >
            {product.name}
          </button>
        </h3>

        <p className="text-[13px] text-[#746962] leading-relaxed mt-1.5 line-clamp-2 flex-1">
          {product.desc || 'Aroma khas dengan ketahanan dan karakter elegan.'}
        </p>

        <div className="mt-4 pt-3 border-t border-[#f2ebe2] flex items-baseline justify-between gap-2">
          <span className="text-base font-bold text-[#211b1b] tabular-nums">
            {formatRupiah(product.price)}
          </span>
          <div className="flex items-center gap-1.5 text-xs text-[#746962] tabular-nums">
            <Star className="w-3.5 h-3.5 fill-[#b58a55] text-[#b58a55] shrink-0" />
            <span className="font-semibold text-[#211b1b]">{ratingValue}</span>
            <span className="text-[#827878]">({reviewsCount})</span>
            <span aria-hidden="true">·</span>
            <span>Terjual {soldCount}</span>
          </div>
        </div>
      </div>
    </article>
  );
}
