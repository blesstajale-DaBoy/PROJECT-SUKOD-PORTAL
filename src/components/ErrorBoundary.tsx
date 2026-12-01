import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isPermissionError: boolean;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      isPermissionError: false,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let message = error?.message || 'An unexpected application error occurred.';
    let isPermissionError = false;

    try {
      const parsed = JSON.parse(message);
      if (parsed && typeof parsed.error === 'string') {
        isPermissionError =
          parsed.error.toLowerCase().includes('permission') ||
          parsed.error.toLowerCase().includes('insufficient');
        message = isPermissionError
          ? `Cloud sync access denied (${parsed.operationType || 'read'} on ${parsed.path || 'workspace'}). Please sign in with an authorized Google account.`
          : parsed.error;
      }
    } catch {
      // Plain error message
    }

    return {
      hasError: true,
      errorMessage: message,
      isPermissionError,
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('SUKOD Portal ErrorBoundary caught:', error, info);
  }

  handleReload = () => {
    this.setState({ hasError: false, errorMessage: '', isPermissionError: false });
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F9F8F7] flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white border border-stone-200 rounded-xl overflow-hidden shadow-sm">
            <div className="bg-[#661224] px-5 py-4 flex items-center gap-3 text-white">
              <AlertTriangle className="w-5 h-5 text-[#FBF1D6] shrink-0" />
              <div>
                <h1 className="text-sm font-bold tracking-tight">
                  SUKOD Portal Recovery
                </h1>
                <p className="text-[11px] text-[#FBF1D6]">
                  Barobo National High School
                </p>
              </div>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-xs text-stone-700 leading-relaxed">
                {this.state.errorMessage}
              </p>
              {this.state.isPermissionError && (
                <p className="text-[11px] text-stone-500 bg-[#FAF8F8] border border-stone-200 rounded-md p-3">
                  Your local session remains safe. Reload the portal and sign in with your verified Google account to resume real-time Auto Cloud Sync.
                </p>
              )}
              <button
                type="button"
                onClick={this.handleReload}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reload SUKOD Portal
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
