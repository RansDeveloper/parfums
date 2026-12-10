import { Heart, Star } from 'lucide-react';
import { formatRupiah, type Product } from '../types';
import { FragranceArtwork } from './FragranceArtwork';

interface ProductCardProps {
  product: Product;
  isFavorite?: boolean;
  onSelectProduct: (product: Product) => void;
}

export function ProductCard({
  product,
  isFavorite = false,
  onSelectProduct,
}: ProductCardProps) {
  const ratingValue = Number(product.rating || 5).toFixed(1);
  const reviewsCount = Number(product.reviews || 0).toLocaleString('id-ID');
  const soldCount = Number(product.sold || 0).toLocaleString('id-ID');

  return (
    <article className="group bg-[#fffdfa] border border-[#eee6dc] flex flex-col transition-transform duration-200 hover:-translate-y-0.5 hover:shadow-md">
      <button
        type="button"
        onClick={() => onSelectProduct(product)}
        className="aspect-[4/3] bg-[#efe8df] overflow-hidden relative w-full block text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#713b45]"
        aria-label={`Lihat detail dan pesan ${product.name}`}
      >
        <FragranceArtwork
          name={product.name}
          category={product.category}
          image={product.image}
        />
        {isFavorite && (
          <span
            className="absolute top-3 right-3 w-8 h-8 rounded-full bg-[#fffdfa]/90 border border-[#e6dbce] flex items-center justify-center text-[#713b45] shadow-sm"
            aria-label="Produk favorit"
          >
            <Heart className="w-4 h-4 fill-[#713b45]" />
          </span>
        )}
      </button>

      <div className="p-5 flex-1 flex flex-col">
        <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.14em] text-[#827878] font-medium">
          <span className="text-[#b58a55] font-semibold truncate">
            {product.category || 'Fragrance'}
          </span>
          {product.tag && (
            <>
              <span aria-hidden="true">·</span>
              <span className="truncate">{product.tag}</span>
            </>
          )}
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
