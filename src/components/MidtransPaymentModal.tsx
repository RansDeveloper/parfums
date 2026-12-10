import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  Check,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  QrCode,
  ShieldCheck,
  Smartphone,
  Store,
  Wallet,
  X,
} from 'lucide-react';
import { formatRupiah } from '../types';

export interface SandboxPaymentResult {
  outcome: 'success' | 'pending' | 'close';
  paymentType?: string;
  transactionId?: string;
  settlementTime?: string;
}

interface MidtransPaymentModalProps {
  open: boolean;
  orderId: string;
  midtransOrderId: string;
  total: number;
  customerName: string;
  customerEmail: string;
  notice?: string;
  onComplete: (result: SandboxPaymentResult) => void | Promise<void>;
}

interface ChannelItem {
  id: string;
  label: string;
  badge?: string;
  group: 'ewallet' | 'card' | 'va' | 'otc' | 'bnpl' | 'qris';
  subtitle: string;
}

const CHANNELS: ChannelItem[] = [
  // E-Wallet
  { id: 'gopay', label: 'GoPay', group: 'ewallet', subtitle: 'Bayar instan lewat aplikasi Gojek / GoPay' },
  { id: 'dana', label: 'DANA', group: 'ewallet', subtitle: 'Bayar menggunakan saldo DANA' },
  { id: 'ovo', label: 'OVO', group: 'ewallet', subtitle: 'Bayar menggunakan OVO Cash / Points' },
  { id: 'shopeepay', label: 'ShopeePay', group: 'ewallet', subtitle: 'Bayar instan lewat ShopeePay' },

  // Card payment
  {
    id: 'credit_card',
    label: 'Kartu Kredit / Debit',
    group: 'card',
    subtitle: 'VISA, Mastercard, JCB, American Express, UnionPay',
  },

  // Bank Transfer (VA)
  { id: 'bca_va', label: 'BCA Virtual Account', group: 'va', subtitle: 'Transfer otomatis via m-BCA / KlikBCA / ATM' },
  { id: 'bri_va', label: 'BRI Virtual Account (BRIVA)', group: 'va', subtitle: 'Transfer otomatis via BRImo / ATM BRI' },
  { id: 'mandiri_va', label: 'Mandiri Virtual Account', group: 'va', subtitle: 'Transfer otomatis via Livin’ by Mandiri' },
  { id: 'bni_va', label: 'BNI Virtual Account', group: 'va', subtitle: 'Transfer otomatis via BNI Mobile / ATM' },
  { id: 'danamon_va', label: 'Danamon Virtual Account', group: 'va', subtitle: 'Transfer otomatis via D-Bank PRO' },
  { id: 'permata_va', label: 'PermataBank Virtual Account', group: 'va', subtitle: 'Transfer otomatis via PermataMobile X' },
  { id: 'cimb_va', label: 'CIMB Niaga Virtual Account', group: 'va', subtitle: 'Transfer otomatis via OCTO Mobile' },
  { id: 'bsi_va', label: 'BSI Virtual Account', group: 'va', subtitle: 'Transfer otomatis via BSI Mobile' },

  // Over the counter
  { id: 'indomaret', label: 'Indomaret', group: 'otc', subtitle: 'Bayar tunai / debit di kasir Indomaret' },
  { id: 'alfamart', label: 'Alfamart', group: 'otc', subtitle: 'Bayar tunai / debit di kasir Alfamart' },

  // Buy Now Pay Later
  { id: 'akulaku', label: 'Akulaku PayLater', group: 'bnpl', subtitle: 'Beli sekarang, bayar nanti atau cicil via Akulaku' },
  { id: 'kredivo', label: 'Kredivo', group: 'bnpl', subtitle: 'Bayar dalam 30 hari atau cicilan 3–12 bulan' },

  // QRIS
  {
    id: 'qris',
    label: 'QRIS',
    badge: 'Semua E-Wallet & Bank',
    group: 'qris',
    subtitle: 'QR Code Standar Pembayaran Nasional',
  },
];

const CATEGORY_META: Array<{
  id: ChannelItem['group'];
  title: string;
  brands: string[];
}> = [
  {
    id: 'ewallet',
    title: 'E-Wallet',
    brands: ['GoPay', 'DANA', 'OVO', 'ShopeePay'],
  },
  {
    id: 'qris',
    title: 'QRIS',
    brands: ['QRIS Nasional (GoPay, DANA, OVO, m-Banking)'],
  },
  {
    id: 'va',
    title: 'Bank Transfer (Virtual Account)',
    brands: ['BCA', 'BRI', 'Mandiri', 'BNI', 'Danamon', 'Permata', 'CIMB', 'BSI'],
  },
  {
    id: 'card',
    title: 'Card Payment',
    brands: ['VISA', 'Mastercard', 'JCB', 'Amex', 'UnionPay'],
  },
  {
    id: 'otc',
    title: 'Over the Counter',
    brands: ['Indomaret', 'Alfamart'],
  },
  {
    id: 'bnpl',
    title: 'Buy Now Pay Later',
    brands: ['Akulaku PayLater', 'Kredivo'],
  },
];

function deterministicDigits(seed: string, length: number): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  let out = '';
  let val = Math.abs(hash);
  while (out.length < length) {
    val = Math.imul(val ^ 0x9e3779b9, 1597334677) >>> 0;
    out += String(val).padStart(9, '0');
  }
  return out.slice(0, length);
}

function QrPreview({ seed }: { seed: string }) {
  const cells = useMemo(() => {
    const size = 21;
    const grid: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

    const drawFinder = (r0: number, c0: number) => {
      for (let r = 0; r < 7; r += 1) {
        for (let c = 0; c < 7; c += 1) {
          const border = r === 0 || r === 6 || c === 0 || c === 6;
          const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          grid[r0 + r][c0 + c] = border || center;
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    const bits = deterministicDigits(seed, size * size);
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        const inTopLeft = r < 8 && c < 8;
        const inTopRight = r < 8 && c >= size - 8;
        const inBottomLeft = r >= size - 8 && c < 8;
        if (!inTopLeft && !inTopRight && !inBottomLeft) {
          const digit = Number(bits[(r * size + c) % bits.length]);
          grid[r][c] = digit % 2 === 0;
        }
      }
    }
    return grid;
  }, [seed]);

  return (
    <svg
      viewBox="0 0 21 21"
      className="w-40 h-40 mx-auto bg-white p-2.5 border border-[#d9e2ec] rounded-md"
      role="img"
      aria-label="Kode QRIS Pembayaran"
    >
      {cells.map((row, rIdx) =>
        row.map((filled, cIdx) =>
          filled ? (
            <rect key={`${rIdx}-${cIdx}`} x={cIdx} y={rIdx} width={1} height={1} fill="#0d2b4e" />
          ) : null,
        ),
      )}
    </svg>
  );
}

function renderGroupIcon(group: ChannelItem['group']) {
  switch (group) {
    case 'ewallet':
      return <Wallet className="w-4 h-4 text-[#0b66c3]" />;
    case 'card':
      return <CreditCard className="w-4 h-4 text-[#0b66c3]" />;
    case 'va':
      return <Building2 className="w-4 h-4 text-[#0b66c3]" />;
    case 'otc':
      return <Store className="w-4 h-4 text-[#0b66c3]" />;
    case 'bnpl':
      return <Smartphone className="w-4 h-4 text-[#0b66c3]" />;
    case 'qris':
      return <QrCode className="w-4 h-4 text-[#0b66c3]" />;
  }
}

export function MidtransPaymentModal({
  open,
  orderId,
  midtransOrderId,
  total,
  customerName,
  customerEmail,
  notice,
  onComplete,
}: MidtransPaymentModalProps) {
  const [expandedGroup, setExpandedGroup] = useState<ChannelItem['group'] | null>('ewallet');
  const [selectedChannel, setSelectedChannel] = useState<ChannelItem | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState(24 * 60 * 60 - 1);

  // Card test inputs (sandbox UI only)
  const [cardNumber, setCardNumber] = useState('4811 1111 1111 1114');
  const [cardExpiry, setCardExpiry] = useState('12/28');
  const [cardCvv, setCardCvv] = useState('123');
  const [bnplTenor, setBnplTenor] = useState<'30d' | '3m' | '6m'>('30d');

  useEffect(() => {
    if (!open) return;
    setSelectedChannel(null);
    setExpandedGroup('ewallet');
    setProcessing(false);
    setRemainingSeconds(24 * 60 * 60 - 1);

    const timer = window.setInterval(() => {
      setRemainingSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, orderId]);

  const paymentCode = useMemo(() => {
    if (!selectedChannel) return '';
    const suffix = deterministicDigits(`${midtransOrderId}-${selectedChannel.id}`, 10);
    if (selectedChannel.id === 'bca_va') return `3901${suffix.slice(0, 10)}`;
    if (selectedChannel.id === 'bri_va') return `26215${suffix.slice(0, 10)}`;
    if (selectedChannel.id === 'mandiri_va') return `70012${suffix.slice(0, 10)}`;
    if (selectedChannel.id === 'bni_va') return `8808${suffix.slice(0, 10)}`;
    if (selectedChannel.id === 'permata_va') return `8528${suffix.slice(0, 10)}`;
    if (selectedChannel.id === 'indomaret') return `IND${suffix.slice(0, 9)}`;
    if (selectedChannel.id === 'alfamart') return `ALF${suffix.slice(0, 9)}`;
    return `8900${suffix.slice(0, 10)}`;
  }, [midtransOrderId, selectedChannel]);

  if (!open) return null;

  const hours = String(Math.floor(remainingSeconds / 3600)).padStart(2, '0');
  const minutes = String(Math.floor((remainingSeconds % 3600) / 60)).padStart(2, '0');
  const seconds = String(remainingSeconds % 60).padStart(2, '0');

  const handleCopy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedText(value);
      window.setTimeout(() => setCopiedText(null), 1800);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const handleConfirmPaid = async () => {
    if (!selectedChannel || processing) return;
    setProcessing(true);
    try {
      const txId = `MT-${Date.now().toString(36).toUpperCase()}-${deterministicDigits(
        `${orderId}-${selectedChannel.id}`,
        6,
      )}`;
      await onComplete({
        outcome: 'success',
        paymentType: selectedChannel.id,
        transactionId: txId,
        settlementTime: new Date().toISOString(),
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleSavePending = async () => {
    if (!selectedChannel || processing) return;
    setProcessing(true);
    try {
      await onComplete({
        outcome: 'pending',
        paymentType: selectedChannel.id,
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleClosePopup = () => {
    if (processing) return;
    void onComplete({ outcome: 'close' });
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-[#071526]/70 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Popup Pembayaran Midtrans"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClosePopup();
      }}
    >
      <div className="w-full max-w-[430px] max-h-[92vh] bg-white rounded-xl shadow-2xl overflow-hidden flex flex-col border border-[#d5e1ee]">
        {/* Midtrans Header */}
        <div className="bg-gradient-to-r from-[#0d2b4e] via-[#123c6c] to-[#0f4c81] text-white px-5 py-4 space-y-3 shrink-0">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-white/15 flex items-center justify-center font-bold text-sm tracking-tight shrink-0">
                HP
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold truncate">High Parfums</p>
                <p className="text-[11px] text-[#b8d4f0] flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 shrink-0" />
                  <span>Midtrans Payment Popup</span>
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleClosePopup}
              className="p-1.5 rounded-md text-white/80 hover:text-white hover:bg-white/10 cursor-pointer"
              aria-label="Tutup popup pembayaran"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="bg-white/10 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] text-[#c5def7]">Total Pembayaran</p>
              <p className="text-lg font-bold tabular-nums">{formatRupiah(total)}</p>
            </div>
            <div className="text-right">
              <p className="text-[11px] text-[#c5def7] inline-flex items-center gap-1 justify-end">
                <Clock className="w-3 h-3" />
                <span className="tabular-nums">
                  {hours}:{minutes}:{seconds}
                </span>
              </p>
              <p className="text-[10px] font-mono text-white/80 truncate max-w-[140px]">
                #{orderId.slice(0, 12)}
              </p>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto bg-[#f6f9fc] p-4 space-y-3">
          {notice && (
            <div className="text-[11px] leading-relaxed text-[#7c5618] bg-[#fff8e6] border border-[#f0dfb2] rounded-lg px-3 py-2">
              {notice}
            </div>
          )}
          {!selectedChannel ? (
            <>
              <div className="flex items-center justify-between px-1">
                <p className="text-xs font-semibold text-[#1e3550]">
                  Pilih Metode Pembayaran
                </p>
                <span className="text-[10px] font-medium text-[#0b66c3] bg-[#e4effb] px-2 py-0.5 rounded">
                  Sandbox Preview
                </span>
              </div>

              <div className="space-y-2">
                {CATEGORY_META.map((cat) => {
                  const groupChannels = CHANNELS.filter((c) => c.group === cat.id);
                  const isOpen = expandedGroup === cat.id;

                  return (
                    <div
                      key={cat.id}
                      className="bg-white border border-[#dfe7f0] rounded-lg overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (groupChannels.length === 1) {
                            setSelectedChannel(groupChannels[0]);
                          } else {
                            setExpandedGroup(isOpen ? null : cat.id);
                          }
                        }}
                        className="w-full px-3.5 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#f8fbff] cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-8 h-8 rounded-md bg-[#eef5fc] flex items-center justify-center shrink-0">
                            {renderGroupIcon(cat.id)}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#142840]">{cat.title}</p>
                            <p className="text-[11px] text-[#5e7187] truncate">
                              {cat.brands.join(' · ')}
                            </p>
                          </div>
                        </div>
                        <ChevronRight
                          className={`w-4 h-4 text-[#7b8ea3] shrink-0 transition-transform ${
                            isOpen && groupChannels.length > 1 ? 'rotate-90' : ''
                          }`}
                        />
                      </button>

                      {isOpen && groupChannels.length > 1 && (
                        <div className="border-t border-[#ebf1f7] bg-[#fbfdff] divide-y divide-[#eef3f8]">
                          {groupChannels.map((ch) => (
                            <button
                              key={ch.id}
                              type="button"
                              onClick={() => setSelectedChannel(ch)}
                              className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[#edf5fd] transition-colors cursor-pointer"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-[#142840]">
                                  {ch.label}
                                </p>
                                <p className="text-[11px] text-[#63778e] truncate">
                                  {ch.subtitle}
                                </p>
                              </div>
                              <ChevronRight className="w-3.5 h-3.5 text-[#0b66c3] shrink-0" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => setSelectedChannel(null)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0b66c3] hover:underline cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Ganti Metode Pembayaran</span>
              </button>

              <div className="bg-white border border-[#dfe7f0] rounded-lg p-4 space-y-4">
                <div className="flex items-start justify-between gap-3 border-b border-[#edf2f7] pb-3">
                  <div>
                    <p className="text-sm font-bold text-[#142840]">{selectedChannel.label}</p>
                    <p className="text-[11px] text-[#5e7187]">{selectedChannel.subtitle}</p>
                  </div>
                  <div className="w-8 h-8 rounded-md bg-[#eef5fc] flex items-center justify-center shrink-0">
                    {renderGroupIcon(selectedChannel.group)}
                  </div>
                </div>

                {selectedChannel.group === 'qris' && (
                  <div className="text-center space-y-3">
                    <QrPreview seed={`${midtransOrderId}-${total}`} />
                    <p className="text-[11px] text-[#5e7187] leading-relaxed">
                      Scan kode QRIS di atas dengan <strong>GoPay, DANA, OVO, ShopeePay</strong>, atau aplikasi mobile banking Anda.
                    </p>
                  </div>
                )}

                {selectedChannel.group === 'ewallet' && (
                  <div className="space-y-3 text-center">
                    <QrPreview seed={`${midtransOrderId}-${selectedChannel.id}`} />
                    <p className="text-[11px] text-[#5e7187] leading-relaxed">
                      Scan QR atau konfirmasi langsung lewat aplikasi{' '}
                      <strong>{selectedChannel.label}</strong> terdaftar atas nama{' '}
                      <strong>{customerName || customerEmail}</strong>.
                    </p>
                  </div>
                )}

                {(selectedChannel.group === 'va' || selectedChannel.group === 'otc') && (
                  <div className="space-y-3">
                    <div className="bg-[#f4f8fc] border border-[#dce7f3] rounded-lg p-3">
                      <p className="text-[11px] text-[#5e7187]">
                        {selectedChannel.group === 'va'
                          ? 'Nomor Virtual Account'
                          : 'Kode Pembayaran Kasir'}
                      </p>
                      <div className="mt-1 flex items-center justify-between gap-2">
                        <span className="font-mono text-base font-bold text-[#0d2b4e] tracking-wider">
                          {paymentCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopy(paymentCode)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[#0b66c3] bg-white border border-[#cfe0f3] rounded hover:bg-[#eaf3fc] cursor-pointer"
                        >
                          {copiedText === paymentCode ? (
                            <>
                              <Check className="w-3 h-3" />
                              <span>Tersalin</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Salin</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                    <p className="text-[11px] text-[#5e7187] leading-relaxed">
                      {selectedChannel.group === 'va'
                        ? 'Masukkan nomor Virtual Account di atas melalui mobile banking atau ATM. Nominal tagihan akan terisi otomatis.'
                        : `Tunjukkan kode pembayaran di atas ke kasir ${selectedChannel.label} sebelum batas waktu berakhir.`}
                    </p>
                  </div>
                )}

                {selectedChannel.group === 'card' && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap gap-1.5 text-[10px] font-bold text-[#142840]">
                      {['VISA', 'Mastercard', 'JCB', 'Amex', 'UnionPay'].map((net) => (
                        <span
                          key={net}
                          className="px-2 py-0.5 bg-[#f2f6fb] border border-[#dce6f2] rounded"
                        >
                          {net}
                        </span>
                      ))}
                    </div>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-semibold text-[#3f5368]">Nomor Kartu</span>
                      <input
                        type="text"
                        value={cardNumber}
                        onChange={(e) => setCardNumber(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono border border-[#d5e1ee] rounded-md focus:outline-none focus:border-[#0b66c3]"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="block space-y-1">
                        <span className="text-[11px] font-semibold text-[#3f5368]">Masa Berlaku</span>
                        <input
                          type="text"
                          value={cardExpiry}
                          onChange={(e) => setCardExpiry(e.target.value)}
                          className="w-full px-3 py-2 text-xs font-mono border border-[#d5e1ee] rounded-md focus:outline-none focus:border-[#0b66c3]"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] font-semibold text-[#3f5368]">CVV</span>
                        <input
                          type="password"
                          maxLength={4}
                          value={cardCvv}
                          onChange={(e) => setCardCvv(e.target.value)}
                          className="w-full px-3 py-2 text-xs font-mono border border-[#d5e1ee] rounded-md focus:outline-none focus:border-[#0b66c3]"
                        />
                      </label>
                    </div>
                  </div>
                )}

                {selectedChannel.group === 'bnpl' && (
                  <div className="space-y-2.5">
                    <p className="text-[11px] font-semibold text-[#3f5368]">
                      Pilih Tenor {selectedChannel.label}
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { id: '30d' as const, label: '30 Hari', amount: total },
                        { id: '3m' as const, label: '3 Bulan', amount: Math.ceil(total / 3) },
                        { id: '6m' as const, label: '6 Bulan', amount: Math.ceil(total / 6) },
                      ].map((plan) => (
                        <button
                          key={plan.id}
                          type="button"
                          onClick={() => setBnplTenor(plan.id)}
                          className={`p-2 rounded-md border text-left cursor-pointer ${
                            bnplTenor === plan.id
                              ? 'border-[#0b66c3] bg-[#edf5fd]'
                              : 'border-[#dce6f2] bg-white'
                          }`}
                        >
                          <p className="text-[11px] font-bold text-[#142840]">{plan.label}</p>
                          <p className="text-[10px] text-[#5e7187] tabular-nums">
                            {formatRupiah(plan.amount)}
                            {plan.id !== '30d' ? '/bln' : ''}
                          </p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-2 pt-2">
                  <button
                    type="button"
                    disabled={processing}
                    onClick={() => void handleConfirmPaid()}
                    className="w-full py-2.5 px-4 bg-[#0b66c3] hover:bg-[#0953a0] text-white text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {processing ? 'Memverifikasi Pembayaran...' : 'Bayar Sekarang'}
                  </button>
                  <button
                    type="button"
                    disabled={processing}
                    onClick={() => void handleSavePending()}
                    className="w-full py-2 px-4 bg-white border border-[#d5e1ee] hover:bg-[#f2f7fc] text-[#334b66] text-xs font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Bayar Nanti (Simpan Status Menunggu)
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="bg-white border-t border-[#e4ecf4] px-4 py-2.5 flex items-center justify-between text-[11px] text-[#6b7e93] shrink-0">
          <span className="truncate">{customerEmail}</span>
          <span className="font-semibold text-[#0d2b4e] shrink-0">Powered by Midtrans</span>
        </div>
      </div>
    </div>
  );
}
