import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { bootstrapProgramme } from './bootstrap';
import { ProgrammeGate } from './ProgrammeGate';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');
const mount = createRoot(root);

// Development only: ?no-builtin hides the data that ships with the app, to see the "no programme" screen.
const useBuiltIn = !(import.meta.env.DEV && new URLSearchParams(window.location.search).has('no-builtin'));

void (async () => {
  try {
    const result = await bootstrapProgramme({ useBuiltIn });
    if (!result.ok) {
      mount.render(
        <StrictMode>
          <ProgrammeGate why={result} />
        </StrictMode>,
      );
      return;
    }
    // The app is loaded only now: its services are built from the programme found above.
    const { App } = await import('./App');
    mount.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  } catch (e) {
    mount.render(<p role="alert" style={{ padding: 16 }}>Could not start: {e instanceof Error ? e.message : String(e)}</p>);
  }
})();
