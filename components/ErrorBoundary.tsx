import React from 'react';
import { AlertTriangle, RotateCcw, Home } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected application error',
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('Application ErrorBoundary caught an error:', error, errorInfo);
  }

  handleReload = () => {
    window.location.reload();
  };

  handleGoDashboard = () => {
    window.location.hash = '#dashboard';
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen w-full bg-[#FAF8F5] text-[#1F1914] flex items-center justify-center p-4 sm:p-6">
        <div className="max-w-md w-full bg-white border border-[#DDD3C4] rounded-sm shadow-lg p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-sm bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>

          <div className="space-y-1.5">
            <h1 className="font-serif-luxury text-xl font-bold text-[#1F1914]">
              কিছু একটা সমস্যা হয়েছে · Something went wrong
            </h1>
            <p className="text-xs text-[#6B5E52] leading-relaxed">
              অ্যাপটি সাময়িকভাবে থেমে গেছে। আপনার ডেটা নিরাপদ আছে — নিচের বাটনে ক্লিক করে আবার চালু করুন।
            </p>
          </div>

          {this.state.errorMessage && (
            <div className="text-[11px] font-mono text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-xs px-3 py-2 break-words text-left">
              {this.state.errorMessage}
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleReload}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-bold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-xs transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>পুনরায় লোড করুন · Reload App</span>
            </button>
            <button
              type="button"
              onClick={this.handleGoDashboard}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-[#2C241E] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer"
            >
              <Home className="w-3.5 h-3.5" />
              <span>ড্যাশবোর্ডে ফিরুন</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
