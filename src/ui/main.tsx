import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { bootstrapProgramme } from './bootstrap';
import { ErrorBoundary } from './components/ErrorBoundary';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');
const mount = createRoot(root);

void (async () => {
  try {
    const result = await bootstrapProgramme();
    if (!result.ok) {
      // Load onboarding & curriculum extractors only when no programme is active.
      const { ProgrammeGate } = await import('./ProgrammeGate');
      mount.render(
        <StrictMode>
          <ErrorBoundary>
            <ProgrammeGate why={result} />
          </ErrorBoundary>
        </StrictMode>,
      );
      return;
    }
    // The app is loaded only now: its services are built from the programme found above.
    const { App } = await import('./App');
    mount.render(
      <StrictMode>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </StrictMode>,
    );
  } catch (e) {
    mount.render(<p role="alert" style={{ padding: 16 }}>Could not start: {e instanceof Error ? e.message : String(e)}</p>);
  }
})();
