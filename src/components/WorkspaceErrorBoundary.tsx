import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface WorkspaceErrorBoundaryProps {
  sectionName: string;
  onRecover?: () => void;
  children: React.ReactNode;
}

interface WorkspaceErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

/**
 * Isolates rendering or WebGL/canvas faults inside Preview Canvas, Timeline,
 * or Co-Director panels so a localized error can never crash the mobile browser tab.
 */
export class WorkspaceErrorBoundary extends React.Component<
  WorkspaceErrorBoundaryProps,
  WorkspaceErrorBoundaryState
> {
  constructor(props: WorkspaceErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: null };
  }

  static getDerivedStateFromError(error: Error): WorkspaceErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected rendering error.',
    };
  }

  componentDidCatch(_error: Error): void {
    // Contained safely within boundary state; recovery button resets this panel cleanly
  }

  private handleRecover = () => {
    this.setState({ hasError: false, errorMessage: null });
    this.props.onRecover?.();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="flex-1 min-h-[160px] p-5 bg-[#0C1018] border border-amber-500/35 rounded-xl m-2 flex flex-col items-center justify-center text-center gap-3"
        >
          <div className="w-9 h-9 rounded-full bg-amber-500/15 border border-amber-500/35 flex items-center justify-center">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
          </div>
          <div className="space-y-1 max-w-sm">
            <h3 className="text-xs font-semibold text-slate-100">
              {this.props.sectionName} paused for safety
            </h3>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {this.state.errorMessage ||
                'A rendering glitch was isolated before it could close your browser tab.'}
            </p>
          </div>
          <button
            type="button"
            onClick={this.handleRecover}
            className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Recover Workspace
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
