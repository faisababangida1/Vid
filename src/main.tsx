import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

declare global {
  interface Window {
    __PULSECUT_MOUNTED__?: boolean;
    __PULSECUT_MARK_MOUNTED__?: () => void;
  }
}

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

  componentDidCatch(): void {
    window.__PULSECUT_MARK_MOUNTED__?.();
  }

  render() {
    if (this.state.errorMessage) {
      return (
        <div className="min-h-screen bg-[#111618] text-[#FFF1DC] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#182023] border border-[#F4835B]/40 rounded-xl p-6 space-y-4">
            <h1 className="text-base font-semibold text-[#FFF1DC]">PulseCut Studio Recovery</h1>
            <p className="text-xs text-[#BFC9C1] leading-relaxed">{this.state.errorMessage}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-[#F4835B] hover:bg-[#f69775] text-[#111618] text-xs font-semibold rounded-lg cursor-pointer"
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

function BootReadyShell({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    window.__PULSECUT_MARK_MOUNTED__?.();
  }, []);
  return <>{children}</>;
}

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('PulseCut Studio root container (#root) is missing.');
}

createRoot(rootEl).render(
  <StudioErrorBoundary>
    <BootReadyShell>
      <App />
    </BootReadyShell>
  </StudioErrorBoundary>
);
