import { useEffect, useMemo, useState } from 'react';
import type { ProgrammeRecord } from '../../../domain/model';
import { useAppData } from '../../AppData';
import { activeProgramme } from '../../bootstrap';
import { download, importer, message, programmeStore, reloadAfterSetup } from '../../setup';
import { ImportFlow } from './ImportFlow';
import { ManualForm } from './ManualForm';
import { SetupFileImport } from './SetupFileImport';

const when = (iso: string | null): string => {
  if (!iso) return 'date unknown';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
};

/** Settings → Programme: the stored programmes, version history with restore, importing files, sharing a setup, building by hand. */
export function ProgrammeTab() {
  const active = activeProgramme();
  const { plan } = useAppData();
  const [records, setRecords] = useState<ProgrammeRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [mode, setMode] = useState<'none' | 'import' | 'setup' | 'manual'>('none');

  const planCodes = useMemo(() => {
    const s = new Set<string>();
    for (const t of plan?.plan.terms ?? []) for (const m of t.modules) if (m.code.trim() !== '') s.add(m.code.trim().toUpperCase());
    return s;
  }, [plan]);

  useEffect(() => {
    (async () => {
      const ids = await programmeStore.list();
      const loaded = await Promise.all(ids.map((id) => programmeStore.load(id)));
      setRecords(loaded.flatMap((l) => (l ? [l.record] : [])));
    })().catch((e: unknown) => setError(message(e)));
  }, []);

  async function restore(r: ProgrammeRecord, versionId: string, number: number) {
    if (!window.confirm(`Go back to version ${number} of ${r.name} ${r.cohort}? Nothing is lost: the other versions stay in the history, and you can switch back.`)) return;
    try {
      await importer.restore(r.id, versionId);
      reloadAfterSetup(null);
    } catch (e) {
      setError(message(e));
    }
  }

  async function exportSetup(r: ProgrammeRecord) {
    try {
      const out = await importer.exportSetup(r.id);
      if (out.warning && !window.confirm(`${out.warning}\n\nDownload it anyway?`)) return;
      download(out.filename, out.text);
      setNotice(`Saved ${out.filename}. It holds the programme only: no plan, grades or settings.`);
    } catch (e) {
      setError(message(e));
    }
  }

  const saved = (r: ProgrammeRecord, how: 'created' | 'new-version') => {
    setNotice(`${how === 'created' ? 'Created' : 'Saved a new version of'} ${r.name} ${r.cohort}. Reloading…`);
    window.setTimeout(() => reloadAfterSetup(null), 700);
  };

  return (
    <>
      {notice && <div className="alert alert-ok" role="status">{notice}</div>}
      {error && <div className="alert alert-bad" role="alert">{error}</div>}

      {active.revision === null && (
        <div className="alert alert-warn">
          You are using the programme that ships with the app (<b>{active.record.name} {active.record.cohort}</b>); it is not stored on this computer, so it cannot be edited or have versions. Import your own curriculum files below to replace it.
        </div>
      )}

      <section className="card">
        <h2>Your programmes</h2>
        {!records && <p className="hint">Loading…</p>}
        {records && records.length === 0 && <p className="hint">No programme is stored yet.</p>}
        <div className="prog-list">
          {records?.map((r) => {
            const isActive = r.id === active.record.id;
            const ordered = [...r.versions].sort((a, b) => b.number - a.number);
            return (
              <div key={r.id} className={`prog-card${isActive ? ' active' : ''}`}>
                <h3>{r.name} {r.cohort} {isActive && <span className="pill">in use</span>}</h3>
                <p className="hint">{ordered.length} version{ordered.length === 1 ? '' : 's'}. Version history:</p>
                <ul className="plain">
                  {ordered.map((v) => (
                    <li key={v.id} className="row">
                      <span>
                        <b>Version {v.number}</b>{v.id === r.activeVersionId && <> <span className="pill">current</span></>}: {v.modules.length} modules, from {v.source.fileNames.join(', ')} ({when(v.createdAt)})
                      </span>
                      {v.id !== r.activeVersionId && <button className="btn btn-sm" onClick={() => void restore(r, v.id, v.number)}>Restore</button>}
                    </li>
                  ))}
                </ul>
                <div className="row">
                  <button className="btn btn-sm" onClick={() => void exportSetup(r)}>Share this setup</button>
                </div>
              </div>
            );
          })}
        </div>
        {!isActiveStored(records, active.record.id) && records && records.length > 0 && (
          <p className="hint">The programme in use is not in this list, so the app is running on its built-in data.</p>
        )}
      </section>

      <section className="card">
        <h2>Add or update a programme</h2>
        <div className="seg" role="tablist" aria-label="Add a programme">
          <button className="seg-btn" role="tab" aria-selected={mode === 'import'} onClick={() => setMode(mode === 'import' ? 'none' : 'import')}>Import curriculum files</button>
          <button className="seg-btn" role="tab" aria-selected={mode === 'setup'} onClick={() => setMode(mode === 'setup' ? 'none' : 'setup')}>Use a setup file</button>
          <button className="seg-btn" role="tab" aria-selected={mode === 'manual'} onClick={() => setMode(mode === 'manual' ? 'none' : 'manual')}>Build by hand</button>
        </div>
        <p className="hint" style={{ marginTop: 8 }}>
          Importing a file for a programme and cohort you already have shows what changed, item by item. Nothing is overwritten: accepted changes become a new version, so the earlier one can be restored.
        </p>
      </section>
      {mode === 'import' && <ImportFlow planCodes={planCodes} onSaved={saved} />}
      {mode === 'setup' && <SetupFileImport onSaved={(r) => saved(r, 'created')} />}
      {mode === 'manual' && <ManualForm onSaved={(r) => saved(r, 'created')} />}
    </>
  );
}

function isActiveStored(records: ProgrammeRecord[] | null, id: string): boolean {
  return !!records?.some((r) => r.id === id);
}
