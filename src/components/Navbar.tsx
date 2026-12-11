import { ShoppingBag, User as UserIcon } from 'lucide-react';
import type { User } from 'firebase/auth';

interface NavbarProps {
  user: User | null;
  displayName: string;
  isAdmin: boolean;
  cartCount: number;
  authLoading: boolean;
  onLogin: () => void;
  onOpenAccount: () => void;
  onOpenCart: () => void;
  onSelectCategory?: (category: 'Semua' | 'Pria' | 'Wanita') => void;
}

export function Navbar({
  user,
  displayName,
  isAdmin,
  cartCount,
  authLoading,
  onLogin,
  onOpenAccount,
  onOpenCart,
  onSelectCategory,
}: NavbarProps) {
  return (
    <header className="sticky top-0 z-30 bg-[#fffdfa]/95 backdrop-blur-md border-b border-[#eee6dc]">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
        <a
          href="#top"
          className="inline-flex items-center gap-2.5 font-serif text-2xl font-bold tracking-[0.12em] text-[#211b1b] whitespace-nowrap shrink-0"
        >
          <img
            src="./favicon.svg"
            alt=""
            aria-hidden="true"
            className="w-7 h-7 rounded-md shrink-0"
          />
          <span>High Parfums</span>
        </a>

        <nav className="hidden md:flex items-center gap-6 text-[13px] font-medium text-[#5e5552]">
          <button
            type="button"
            onClick={() => onSelectCategory?.('Semua')}
            className="hover:text-[#713b45] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Koleksi
          </button>
          <button
            type="button"
            onClick={() => onSelectCategory?.('Pria')}
            className="hover:text-[#713b45] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Parfum Pria
          </button>
          <button
            type="button"
            onClick={() => onSelectCategory?.('Wanita')}
            className="hover:text-[#713b45] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Parfum Wanita
          </button>
          <a
            href="#tentang"
            className="hover:text-[#713b45] transition-colors whitespace-nowrap shrink-0"
          >
            Tentang Kami
          </a>
          <button
            type="button"
            onClick={onOpenAccount}
            className="hover:text-[#713b45] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Akun Saya
          </button>
          {isAdmin && (
            <a
              href="#admin"
              className="hover:text-[#713b45] transition-colors whitespace-nowrap shrink-0"
            >
              Kelola Produk
            </a>
          )}
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
          {user ? (
            <button
              type="button"
              onClick={onOpenAccount}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#211b1b] bg-[#f3ebe3] hover:bg-[#eadfd4] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer max-w-[170px]"
              title={user.email ?? 'Akun Firebase'}
            >
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={displayName}
                  referrerPolicy="no-referrer"
                  className="w-5 h-5 rounded-full object-cover shrink-0"
                />
              ) : (
                <UserIcon className="w-4 h-4 text-[#713b45] shrink-0" />
              )}
              <span className="truncate">{displayName}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onLogin}
              disabled={authLoading}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#713b45] bg-[#f3ebe3] hover:bg-[#eadfd4] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <UserIcon className="w-3.5 h-3.5 shrink-0" />
              <span>{authLoading ? 'Memproses...' : 'Masuk Google'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenCart}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#211b1b] hover:bg-[#713b45] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
          >
            <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
            <span>Keranjang ({cartCount})</span>
          </button>
        </div>
      </div>
    </header>
  );
}
