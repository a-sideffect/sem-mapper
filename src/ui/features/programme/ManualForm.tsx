import { Icon } from '../../components/Icon';
import { useState } from 'react';
import type { ModuleType, ProgrammeRecord } from '../../../domain/model';
import { manualProblems, type ManualBucket } from '../../../domain/programme';
import { editor, message, newProgrammeDefaults } from '../../setup';

const KINDS: ModuleType[] = ['Core', 'MPE', 'ICC', 'BDE'];

const START: ManualBucket[] = [
  { label: 'Core', requiredAU: 0, kind: 'Core' },
  { label: 'MPE', requiredAU: 0, kind: 'MPE' },
  { label: 'BDE', requiredAU: 0, kind: 'BDE' },
];

/** Build a programme by hand: a name, a cohort and the buckets with their minimum AU. Modules and rules are added in Settings afterwards. */
export function ManualForm({ onSaved }: { onSaved(record: ProgrammeRecord): void }) {
  const [name, setName] = useState('');
  const [cohort, setCohort] = useState('');
  const [buckets, setBuckets] = useState<ManualBucket[]>(START);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const problems = manualProblems({ name, cohort, buckets });
  const total = buckets.reduce((a, b) => a + (Number.isFinite(b.requiredAU) ? b.requiredAU : 0), 0);
  const set = (i: number, patch: Partial<ManualBucket>) => setBuckets((bs) => bs.map((b, j) => (j === i ? { ...b, ...patch } : b)));

  async function save() {
    setBusy(true);
    setError(null);
    try {
      onSaved(await editor.createManual({ name, cohort, buckets }, newProgrammeDefaults));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>Build a programme by hand</h2>
      <p className="hint">Give it a name and a cohort, then list its buckets with the minimum AU each needs. You add the modules and the other requirements afterwards in Settings.</p>
      <div className="form-pair">
        <label>Programme name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Computer Science" aria-label="Programme name" /></label>
        <label>Cohort<input value={cohort} onChange={(e) => setCohort(e.target.value)} placeholder="e.g. AY2025" aria-label="Cohort" /></label>
      </div>
      <div className="bucket-edits">
        {buckets.map((b, i) => (
          <div className="bucket-edit" key={i}>
            <label className="dlg-field bucket-name">Bucket<input type="text" value={b.label} onChange={(e) => set(i, { label: e.target.value })} aria-label={`Bucket ${i + 1} name`} /></label>
            <label className="dlg-field">Counts as<select value={b.kind} onChange={(e) => set(i, { kind: e.target.value as ModuleType })} aria-label={`Bucket ${i + 1} kind`}>{KINDS.map((k) => <option key={k}>{k}</option>)}</select></label>
            <label className="dlg-field">Group (optional)<input type="text" value={b.group ?? ''} onChange={(e) => set(i, { group: e.target.value })} aria-label={`Bucket ${i + 1} group`} placeholder="e.g. ICC" /></label>
            <label className="dlg-field">Minimum AU<input type="number" min={0} value={Number.isFinite(b.requiredAU) ? b.requiredAU : ''} onChange={(e) => set(i, { requiredAU: e.target.value === '' ? NaN : Number(e.target.value) })} aria-label={`Bucket ${i + 1} minimum AU`} /></label>
            <button className="btn btn-quiet btn-sm btn-danger bucket-remove" aria-label={`Remove bucket ${i + 1}`} onClick={() => setBuckets((bs) => bs.filter((_, j) => j !== i))}>Remove</button>
          </div>
        ))}
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn btn-sm" onClick={() => setBuckets((bs) => [...bs, { label: '', requiredAU: 0, kind: 'Core' }])}><Icon name="plus" size={16} />Add a bucket</button>
        <span className="hint">Total: {total} AU</span>
      </div>
      {error && <div className="alert alert-bad" role="alert" style={{ marginTop: 10 }}>{error}</div>}
      {problems.length > 0 && <ul className="plain hint">{problems.map((p, i) => <li key={i}>{p.message}</li>)}</ul>}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn btn-primary" disabled={busy || problems.length > 0} onClick={() => void save()}>Create the programme</button>
      </div>
    </section>
  );
}
