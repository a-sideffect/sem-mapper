import { useState } from 'react';
import type { ProgrammeRecord } from '../../../domain/model';
import { importer, message } from '../../setup';

/** Read a shared setup file (a programme, never a plan or grades) and save it as a new programme after the student confirms. */
export function SetupFileImport({ onSaved }: { onSaved(record: ProgrammeRecord): void }) {
  const [record, setRecord] = useState<ProgrammeRecord | null>(null);
  const [exists, setExists] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setProblems([]);
    setRecord(null);
    try {
      const r = await importer.readSetup(await file.text());
      if (!r.ok) {
        setProblems(r.problems);
        return;
      }
      setRecord(r.record);
      setExists(r.relation.kind === 'same-cohort');
    } catch (e) {
      setError(message(e));
    }
  }

  async function save() {
    if (!record) return;
    try {
      onSaved(await importer.saveImportedSetup(record));
    } catch (e) {
      setError(message(e));
    }
  }

  return (
    <section className="card">
      <h2>Use a setup file</h2>
      <p className="hint">A programme exported from Sem Mapper. Nothing is saved until you confirm.</p>
      <label className="btn file-label">
        Choose a setup file
        <input
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            void onFile(e.target.files?.[0]);
            e.target.value = '';
          }}
          aria-label="Setup file"
        />
      </label>
      {problems.length > 0 && <div className="alert alert-bad" role="alert" style={{ marginTop: 10 }}>{problems.map((p, i) => <div key={i}>{p}</div>)}</div>}
      {error && <div className="alert alert-bad" role="alert" style={{ marginTop: 10 }}>{error}</div>}
      {record && (
        <div style={{ marginTop: 12 }}>
          <p><b>{record.name} {record.cohort}</b>: {record.versions.length} version{record.versions.length === 1 ? '' : 's'}, {record.versions.find((v) => v.id === record.activeVersionId)?.modules.length ?? 0} modules.</p>
          {record.versions.some((v) => v.source.restricted) && <div className="alert alert-warn small">Its source was marked "Classification: Restricted".</div>}
          {exists
            ? <div className="alert alert-warn">This programme and cohort is already stored, so the file will not be imported (it is never written over a stored programme). Use Settings → Programme to import changes from curriculum files instead.</div>
            : <button className="btn btn-primary" onClick={() => void save()}>Save this programme</button>}
        </div>
      )}
    </section>
  );
}
