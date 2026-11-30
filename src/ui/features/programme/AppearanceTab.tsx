import { useState } from 'react';
import { useAppData } from '../../AppData';
import { services } from '../../services';

type Choice = 'system' | 'light' | 'dark';

/** Settings → Appearance: the theme. "Same as the system" follows the device. */
export function AppearanceTab() {
  const { settings, refresh } = useAppData();
  const [error, setError] = useState<string | null>(null);
  const saved = settings.effective.theme;
  const current: Choice = saved === 'light' || saved === 'dark' ? saved : 'system';

  async function choose(c: Choice) {
    try {
      await services.settings.setTheme(c === 'system' ? null : c);
      await refresh();
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <section className="card">
      <h2>Appearance</h2>
      {error && <div className="alert alert-bad" role="alert">{error}</div>}
      <div className="seg" role="radiogroup" aria-label="Theme">
        {(['system', 'light', 'dark'] as const).map((c) => (
          <button key={c} className="seg-btn" role="radio" aria-checked={current === c} aria-selected={current === c} onClick={() => void choose(c)}>
            {c === 'system' ? 'Same as the system' : c === 'light' ? 'Light' : 'Dark'}
          </button>
        ))}
      </div>
      <p className="hint" style={{ marginTop: 8 }}>The sun/moon button in the header switches between light and dark too.</p>
    </section>
  );
}
