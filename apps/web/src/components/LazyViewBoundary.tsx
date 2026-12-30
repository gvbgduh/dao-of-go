import { Component, Suspense, type ReactNode } from 'react';

interface ChunkErrorBoundaryProps {
  readonly resetKey?: string | number | null;
  readonly backLabel?: string;
  readonly onBack?: () => void;
  readonly children: ReactNode;
}

interface ChunkErrorBoundaryState {
  readonly hasError: boolean;
}

class ChunkErrorBoundary extends Component<ChunkErrorBoundaryProps, ChunkErrorBoundaryState> {
  state: ChunkErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ChunkErrorBoundaryState {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: ChunkErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="flex min-h-[260px] h-dvh w-full items-center justify-center bg-[var(--bg-canvas)] p-6 text-[var(--text-primary)]"
        >
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border-glass)] bg-[var(--bg-surface-strong)] p-5 shadow-lg">
            <div className="space-y-1">
              <h2 className="text-base font-semibold">Failed to load view</h2>
              <p className="text-sm text-[var(--text-secondary)]">
                Something interrupted loading this screen. Check your connection and reload to retry.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[var(--accent-azure)] px-4 py-2 text-sm font-semibold text-[var(--accent-azure-ink)] hover:opacity-90"
                onClick={() => window.location.reload()}
              >
                Reload Page
              </button>
              {this.props.onBack && (
                <button
                  type="button"
                  className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[var(--border-glass)] bg-[var(--bg-elevated)] px-4 py-2 text-sm font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  onClick={this.props.onBack}
                >
                  {this.props.backLabel ?? 'Back to Sanctuary'}
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export interface LazyViewBoundaryProps {
  readonly label: string;
  readonly resetKey?: string | number | null;
  readonly backLabel?: string;
  readonly onBack?: () => void;
  readonly children: ReactNode;
}

export function LazyViewBoundary({
  label,
  resetKey,
  backLabel,
  onBack,
  children,
}: LazyViewBoundaryProps) {
  return (
    <ChunkErrorBoundary resetKey={resetKey} backLabel={backLabel} onBack={onBack}>
      <Suspense
        fallback={
          <div
            role="status"
            aria-live="polite"
            className="flex h-dvh w-full items-center justify-center bg-[var(--bg-canvas)] p-6 text-sm text-[var(--text-secondary)]"
          >
            <span>{label}</span>
          </div>
        }
      >
        {children}
      </Suspense>
    </ChunkErrorBoundary>
  );
}

interface Board3DLoadBoundaryProps {
  readonly onError: () => void;
  readonly children: ReactNode;
}

interface Board3DLoadBoundaryState {
  readonly failed: boolean;
}

export class Board3DLoadBoundary extends Component<Board3DLoadBoundaryProps, Board3DLoadBoundaryState> {
  state: Board3DLoadBoundaryState = { failed: false };

  static getDerivedStateFromError(): Board3DLoadBoundaryState {
    return { failed: true };
  }

  componentDidCatch(): void {
    this.props.onError();
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

export function Board3DSuspenseFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex h-full w-full items-center justify-center bg-[var(--bg-canvas)] text-sm text-[var(--text-muted)]"
    >
      <span>Loading 3D board…</span>
    </div>
  );
}
