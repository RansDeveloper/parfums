import { Plus, Star } from 'lucide-react';
import { formatRupiah, type Product } from '../types';
import { FragranceArtwork } from './FragranceArtwork';

interface ProductCardProps {
  product: Product;
  onAddToCart: (product: Product) => void;
}

export function ProductCard({ product, onAddToCart }: ProductCardProps) {
  const ratingValue = Number(product.rating || 5).toFixed(1);
  const reviewsCount = Number(product.reviews || 0).toLocaleString('id-ID');
  const soldCount = Number(product.sold || 0).toLocaleString('id-ID');

  return (
    <article className="group bg-[#fffdfa] border border-[#eee6dc] flex flex-col transition-transform duration-200 hover:-translate-y-0.5 hover:shadow-md">
      <div className="aspect-[4/3] bg-[#efe8df] overflow-hidden relative">
        <FragranceArtwork
          name={product.name}
          category={product.category}
          image={product.image}
        />
      </div>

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

        <h3 className="font-serif text-[22px] leading-snug text-[#211b1b] mt-2 font-semibold">
          {product.name}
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

        <button
          type="button"
          onClick={() => onAddToCart(product)}
          className="mt-4 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#211b1b] hover:bg-[#713b45] text-white text-xs font-semibold tracking-wide rounded-md transition-colors cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5 shrink-0" />
          <span>Tambah ke Keranjang</span>
        </button>
      </div>
    </article>
  );
}
