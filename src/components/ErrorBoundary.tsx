import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    let readable = error.message;
    try {
      const parsed = JSON.parse(error.message) as { error?: string; path?: string; operationType?: string };
      if (parsed && parsed.error) {
        readable = `${parsed.error}${parsed.path ? ` (${parsed.operationType ?? 'op'}: ${parsed.path})` : ''}`;
      }
    } catch {
      // Plain error message
    }
    return { hasError: true, message: readable };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('Application ErrorBoundary caught:', error, errorInfo);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#faf7f2] text-[#211b1b] flex items-center justify-center px-6 py-12">
          <div className="max-w-lg w-full bg-[#fffdfa] border border-[#e6dbce] p-8 space-y-4">
            <p className="text-xs uppercase tracking-[0.2em] text-[#713b45] font-semibold">
              Terjadi Kendala
            </p>
            <h1 className="font-serif text-3xl text-[#211b1b]">
              Koneksi layanan terganggu
            </h1>
            <p className="text-sm text-[#645a56] leading-relaxed">
              {this.state.message || 'Silakan muat ulang halaman atau periksa izin akses akun Anda.'}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-6 py-3 bg-[#211b1b] text-white text-xs font-semibold tracking-wide hover:bg-[#713b45] transition-colors cursor-pointer"
            >
              Muat Ulang Halaman
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
