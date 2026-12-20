import { useEffect, useMemo, useRef, useState } from 'react';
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

  const reloadTimer = useRef<number | null>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      const ids = await programmeStore.list();
      const loaded = await Promise.all(ids.map((id) => programmeStore.load(id)));
      if (!alive) return;
      setRecords(loaded.flatMap((l) => (l ? [l.record] : [])));
      setError(null);
    })().catch((e: unknown) => {
      if (alive) setError(message(e));
    });
    return () => {
      alive = false;
      if (reloadTimer.current !== null) window.clearTimeout(reloadTimer.current);
    };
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
    if (how === 'created' && plan && plan.plan.programmeId !== r.id) {
      setNotice(`Saved ${r.name} ${r.cohort} alongside your active programme (${active.programme.name} ${active.record.cohort}). Your current plan stays on ${active.programme.name}.`);
      setMode('none');
      programmeStore.load(r.id).then((loaded) => {
        if (loaded) setRecords((prev) => (prev ? [...prev.filter((x) => x.id !== r.id), loaded.record] : [loaded.record]));
      }).catch((e: unknown) => setError(message(e)));
      return;
    }
    setNotice(`${how === 'created' ? 'Created' : 'Saved a new version of'} ${r.name} ${r.cohort}. Reloading…`);
    reloadTimer.current = window.setTimeout(() => reloadAfterSetup(null), 700);
  };

  return (
    <>
      {notice && <div className="alert alert-ok" role="status">{notice}</div>}
      {error && <div className="alert alert-bad" role="alert">{error}</div>}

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
      </section>

      <section className="card">
        <h2>Add or update a programme</h2>
        <div className="seg" role="group" aria-label="Add a programme">
          <button className="seg-btn" aria-pressed={mode === 'import'} onClick={() => setMode(mode === 'import' ? 'none' : 'import')}>Import curriculum files</button>
          <button className="seg-btn" aria-pressed={mode === 'setup'} onClick={() => setMode(mode === 'setup' ? 'none' : 'setup')}>Use a setup file</button>
          <button className="seg-btn" aria-pressed={mode === 'manual'} onClick={() => setMode(mode === 'manual' ? 'none' : 'manual')}>Build by hand</button>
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

