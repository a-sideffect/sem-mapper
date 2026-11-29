import { useState } from 'react';
import { BundleError, type Bundle } from '../../app/import/bundle';
import { totalAU } from '../../domain/model';
import { useAppData } from '../AppData';
import { services } from '../services';
import { GpaMapperImport } from './GpaMapperImport';

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Loaded = { kind: 'gpa-mapper'; text: string } | { kind: 'bundle'; bundle: Bundle };

/** Import from a JSON file: a Sem Mapper export (backup) or an export from the old gpa mapper app. */
export function FileImport({ onDone }: { onDone(message: string): void }) {
  const { plan: saved, refresh } = useAppData();
  const [fileName, setFileName] = useState('');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onFile(file: File | undefined) {
    setLoaded(null);
    setError(null);
    if (!file) return;
    setFileName(file.name);
    try {
      const text = await file.text();
      const format = services.imports.detectFormat(text);
      if (format === 'gpa-mapper') setLoaded({ kind: 'gpa-mapper', text });
      else if (format === 'bundle') setLoaded({ kind: 'bundle', bundle: services.imports.parseBundle(text) });
      else setError('This is not a Sem Mapper export or a gpa mapper export.');
    } catch (e) {
      setError(e instanceof BundleError && e.problems.length ? `${e.message} First problem: ${e.problems[0]}` : messageOf(e));
    }
  }

  async function restore(bundle: Bundle) {
    if (saved && !window.confirm('Replace your saved plan and settings with this file? The old versions are kept as backups.')) return;
    try {
      await services.imports.commitBundle(bundle, saved ? saved.revision : null);
      await refresh();
      setLoaded(null);
      onDone(`Restored “${bundle.plan.name}”: ${bundle.plan.terms.length} terms.`);
    } catch (e) {
      setError(messageOf(e));
      await refresh();
    }
  }

  return (
    <section className="card">
      <h2>Import a JSON file</h2>
      <p className="hint">
        A Sem Mapper backup (the Export button) or a file exported by the old gpa mapper app. You see what will be saved before anything is written.
      </p>
      <div className="row" style={{ marginTop: 10 }}>
        <label className="btn btn-primary file-label">
          Choose JSON file
          <input type="file" accept="application/json,.json" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {fileName && <span className="hint">{fileName}</span>}
      </div>
      {error && <div className="alert alert-bad" style={{ marginTop: 10 }}>{error}</div>}

      {loaded?.kind === 'gpa-mapper' && (
        <GpaMapperImport
          text={loaded.text}
          onCancel={() => setLoaded(null)}
          onDone={(m) => {
            setLoaded(null);
            onDone(m);
          }}
        />
      )}

      {loaded?.kind === 'bundle' && (
        <div style={{ marginTop: 12 }}>
          <div className="alert alert-info">
            Sem Mapper backup · “{loaded.bundle.plan.name}” · {loaded.bundle.plan.terms.length} terms ·{' '}
            {loaded.bundle.plan.terms.reduce((n, t) => n + t.modules.length, 0)} modules ·{' '}
            {totalAU(loaded.bundle.plan.terms.flatMap((t) => t.modules))} AU
            {loaded.bundle.exportedAt ? ` · exported ${new Date(loaded.bundle.exportedAt).toLocaleString()}` : ''}
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn btn-primary" onClick={() => void restore(loaded.bundle)}>
              {saved ? 'Replace saved plan' : 'Restore this plan'}
            </button>
            <button className="btn" onClick={() => setLoaded(null)}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}
