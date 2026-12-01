import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { bootstrapProgramme } from './bootstrap';
import { ProgrammeGate } from './ProgrammeGate';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');
const mount = createRoot(root);

void (async () => {
  try {
    const result = await bootstrapProgramme();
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
