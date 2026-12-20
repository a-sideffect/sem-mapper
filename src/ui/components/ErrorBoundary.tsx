import { Component, type ErrorInfo, type ReactNode } from 'react';
import { demoMode, resetDemo } from '../bootstrap';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
  resetError: string | null;
  resetting: boolean;
}

/** Catches uncaught render errors so the app never unmounts to a blank page. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, resetError: null, resetting: false };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Sem Mapper render error:', error, info.componentStack);
  }

  private async handleResetDemo(): Promise<void> {
    this.setState({ resetting: true, resetError: null });
    try {
      await resetDemo();
    } catch (e) {
      this.setState({
        resetting: false,
        resetError: e instanceof Error ? e.message : String(e),
      });
    }
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <main className="container" style={{ maxWidth: 640, padding: '48px 20px' }}>
        <section className="card" role="alert">
          <h2>Something went wrong</h2>
          <p className="hint" style={{ marginTop: 8 }}>
            The screen hit an unexpected error. Your saved data has not been deleted. Reloading usually fixes it.
          </p>
          <p className="alert alert-bad" style={{ marginTop: 12, fontFamily: 'monospace', fontSize: 13 }}>
            {this.state.error.message}
          </p>
          {this.state.resetError && (
            <p className="alert alert-bad" style={{ marginTop: 8 }}>
              Could not reset the demo: {this.state.resetError}
            </p>
          )}
          <div className="row" style={{ marginTop: 16 }}>
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
              Reload
            </button>
            {demoMode && (
              <button type="button" className="btn" disabled={this.state.resetting} onClick={() => void this.handleResetDemo()}>
                {this.state.resetting ? 'Resetting…' : 'Reset demo'}
              </button>
            )}
          </div>
        </section>
      </main>
    );
  }
}
