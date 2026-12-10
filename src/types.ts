export const ADMIN_EMAIL = 'rendibanjar3@gmail.com';

export const LIMITS = {
  MAX_NAME_LENGTH: 120,
  MAX_CATEGORY_LENGTH: 80,
  MAX_DESC_LENGTH: 400,
  MAX_IMAGE_LENGTH: 500,
  MAX_TAG_LENGTH: 40,
  MAX_PHONE_LENGTH: 30,
  MAX_ADDRESS_LENGTH: 500,
  MAX_COURIER_LENGTH: 80,
  MAX_ORDER_ITEMS: 50,
  MAX_PAYMENT_STATUS_LENGTH: 30,
  MAX_MIDTRANS_ID_LENGTH: 100,
  MAX_PAYMENT_TYPE_LENGTH: 64,
  MAX_SNAP_TOKEN_LENGTH: 256,
  MAX_REDIRECT_URL_LENGTH: 500,
  MAX_PAID_AT_LENGTH: 64,
} as const;

export const COURIER_OPTIONS = [
  { id: 'jne', label: 'JNE Reguler', cost: 12000 },
  { id: 'jnt', label: 'J&T Express', cost: 14000 },
  { id: 'sicepat', label: 'SiCepat REG', cost: 10000 },
  { id: 'posaja', label: 'PosAja', cost: 15000 },
  { id: 'anteraja', label: 'AnterAja', cost: 18000 },
] as const;

export const MIDTRANS_PAYMENT_METHOD = 'Midtrans (QRIS, VA, E-Wallet, Kartu)' as const;

export const PAYMENT_METHODS = [
  MIDTRANS_PAYMENT_METHOD,
  'DANA',
  'Transfer bank (konfirmasi manual)',
] as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = [
  'unpaid',
  'pending',
  'paid',
  'failed',
  'expired',
  'cancelled',
  'refunded',
] as const;

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const ORDER_STATUSES = [
  'Menunggu pembayaran',
  'Menunggu konfirmasi',
  'Diproses',
  'Dikirim',
  'Selesai',
  'Dibatalkan',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type SortOption = 'default' | 'sold' | 'rating' | 'price-low' | 'price-high';

export interface Product {
  id: string;
  name: string;
  category: string;
  price: number;
  rating: number;
  reviews: number;
  sold: number;
  desc: string;
  image: string;
  tag: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  providerId?: string;
  phone?: string;
  defaultAddress?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  lastLoginAt?: unknown;
}

export interface OrderItem {
  productId: string;
  name: string;
  price: number;
  quantity: number;
}

export interface Order {
  id: string;
  customerUid: string;
  customerEmail: string;
  customerName: string;
  phone: string;
  address: string;
  courier: string;
  payment: PaymentMethod;
  items: OrderItem[];
  subtotal: number;
  shipping: number;
  total: number;
  status: OrderStatus;
  paymentStatus?: PaymentStatus;
  midtransOrderId?: string;
  midtransTransactionId?: string;
  midtransPaymentType?: string;
  midtransSnapToken?: string;
  midtransRedirectUrl?: string;
  paidAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProductReview {
  id: string;
  productId: string;
  authorUid: string;
  authorName: string;
  rating: number;
  comment: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FavoriteItem {
  userId: string;
  productId: string;
  createdAt?: unknown;
}

export function isAdminEmail(email?: string | null): boolean {
  return (email ?? '').trim().toLowerCase() === ADMIN_EMAIL;
}

export function formatRupiah(amount: number): string {
  return 'Rp' + Math.round(Number(amount || 0)).toLocaleString('id-ID');
}

export function sanitizeText(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

export function formatPaymentStatusLabel(status?: PaymentStatus): string {
  switch (status) {
    case 'paid':
      return 'Lunas';
    case 'pending':
      return 'Menunggu Pembayaran';
    case 'failed':
      return 'Pembayaran Gagal';
    case 'expired':
      return 'Kedaluwarsa';
    case 'cancelled':
      return 'Dibatalkan';
    case 'refunded':
      return 'Dana Dikembalikan';
    case 'unpaid':
    default:
      return 'Belum Dibayar';
  }
}
