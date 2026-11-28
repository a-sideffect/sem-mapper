import { useEffect, useState } from 'react';
import { totalAU } from '../domain/model/au';

interface Health {
  ok: boolean;
  app: string;
}

// Phase 0 hello-world: proves UI -> API -> domain wiring. Replaced in later phases.
export function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => (r.ok ? (r.json() as Promise<Health>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(setHealth)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 640, margin: '0 auto', padding: 16 }}>
      <h1>Sem Mapper</h1>
      <p>Phase 0 scaffold.</p>
      <p>API: {error ? `error (${error})` : health ? `${health.app} is up` : 'checking…'}</p>
      <p>Domain check: 3 + 4 + 3 AU = {totalAU([{ au: 3 }, { au: 4 }, { au: 3 }])}</p>
    </main>
  );
}
