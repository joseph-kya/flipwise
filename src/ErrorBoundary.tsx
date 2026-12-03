import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from './ui';

export interface ErrorBoundaryProps {
  scope: string;
  resetKey?: string;
  variant?: 'page' | 'route' | 'sheet';
  onGoHome?: () => void;
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[Flipwise] Unhandled error in ${this.props.scope}:`, error, info.componentStack);
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private handleRetry = (): void => {
    this.setState({ error: null });
  };

  private handleGoHome = (): void => {
    this.setState({ error: null });
    if (this.props.onGoHome) {
      this.props.onGoHome();
      return;
    }
    if (typeof window !== 'undefined') {
      if (window.location.hash !== '#/') {
        window.location.hash = '#/';
      } else if (this.props.variant === 'page') {
        window.location.reload();
      }
    }
  };

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;

    const variant = this.props.variant ?? 'route';
    const message =
      variant === 'page'
        ? 'Flipwise hit an unexpected error. Your study progress is saved.'
        : 'This screen hit an unexpected error. Your study progress is saved.';

    const card = (
      <section className="error-boundary-card" role="alert" aria-live="assertive">
        <h2 className="error-boundary-title">Something went wrong</h2>
        <p className="error-boundary-body">{message}</p>
        <div className="error-boundary-actions">
          <Button variant="primary" onClick={this.handleRetry}>
            Retry
          </Button>
          <Button variant="secondary" onClick={this.handleGoHome}>
            Go home
          </Button>
        </div>
      </section>
    );

    if (variant === 'page') {
      return <div className="error-boundary-page">{card}</div>;
    }
    if (variant === 'sheet') {
      return (
        <div className="error-boundary-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Error">
          {card}
        </div>
      );
    }
    return <div className="error-boundary-route">{card}</div>;
  }
}
