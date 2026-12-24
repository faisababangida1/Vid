import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

interface ErrorBoundaryState {
  errorMessage: string | null;
}

class StudioErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { errorMessage: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      errorMessage: error instanceof Error ? error.message : 'Unexpected studio runtime error.',
    };
  }

  render() {
    if (this.state.errorMessage) {
      return (
        <div className="min-h-screen bg-[#0B0D12] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#12161F] border border-[#232B3B] rounded-xl p-6 space-y-4">
            <h1 className="text-base font-semibold text-white">PulseCut Studio Recovery</h1>
            <p className="text-xs text-slate-300 leading-relaxed">{this.state.errorMessage}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              Reload Studio
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StudioErrorBoundary>
    <App />
  </StudioErrorBoundary>
);
