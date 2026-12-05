import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Application ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="fixed inset-0 bg-[#0d110e] text-[#f2f3ee] flex items-center justify-center p-6">
          <div className="tactical-panel max-w-md w-full p-7 rounded-sm">
            <h1 className="font-display font-bold text-3xl text-[#e5a928] tracking-wider uppercase mb-2">
              Connection Interrupted
            </h1>
            <p className="text-sm text-[#c5cdc0] mb-5 leading-relaxed">
              Something went wrong while loading your combat session or match records. Reload to reconnect cleanly.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full py-2.5 px-4 bg-[#e5a928] hover:bg-[#f0b73a] text-[#111512] font-display font-bold text-lg tracking-wider uppercase rounded-sm cursor-pointer"
            >
              Reload Game
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
