import { useMemo, useState } from 'react';
import type { RequirementInstance } from '../../../domain/requirements';
import { createDefaultTemplateRegistry } from '../../../domain/requirements';
import { activeProgramme } from '../../bootstrap';
import { editor, message, reloadAfterSetup } from '../../setup';

const registry = createDefaultTemplateRegistry();

/** A starting point for each kind of requirement, so a new one never begins from an empty box. */
const EXAMPLES: Record<string, unknown> = {
  minAU: { bucket: '*', n: 120 },
  minCount: { bucket: 'mpe', codePattern: 'SC4xxx', n: 2 },
  slotCount: { bucket: 'core', n: 10 },
  pickNFrom: { list: ['AB1001', 'AB1002'], n: 1 },
  alternativePaths: { paths: [{ id: 'a', label: 'Path A', requirements: [] }, { id: 'b', label: 'Path B', requirements: [] }] },
  spill: { fromBucket: 'bde', toBucket: 'mpe', whenSatisfied: 'bucket-bde' },
  award: { lists: [{ id: 'x', name: 'Example', codes: ['AB1001'] }], minCourses: 3, minAU: 9, maxAwards: 2, noDoubleCount: true },
  termConstraint: { kind: 'exclusive-term', code: 'AB4001', name: 'the internship', requireLetterGrade: false },
  honoursBand: { bands: [{ label: 'First Class', minCGPA: 4.5 }, { label: 'Second Class Upper', minCGPA: 4 }] },
  distinction: { minCGPA: 4.5, moduleCode: 'AB4000', minGrade: 'A-' },
};

interface Row {
  key: number;
  id: string;
  template: string;
  label: string;
  json: string;
}

let nextKey = 1;
const toRow = (r: RequirementInstance): Row => ({ key: nextKey++, id: r.id, template: r.template, label: r.label ?? '', json: JSON.stringify(r.params, null, 2) });

function parse(row: Row): { instance: RequirementInstance | null; problems: string[] } {
  let params: unknown;
  try {
    params = JSON.parse(row.json);
  } catch {
    return { instance: null, problems: ['The settings are not valid JSON yet.'] };
  }
  const instance: RequirementInstance = { id: row.id.trim(), template: row.template, ...(row.label.trim() ? { label: row.label.trim() } : {}), params };
  const problems = registry.validate(instance);
  if (instance.id === '') problems.push('It needs an id.');
  return { instance, problems };
}

/** Settings → Requirements: edit the active programme's requirements. Saving makes a new version; the earlier one can be restored. */
export function RequirementsTab() {
  const active = activeProgramme();
  const stored = active.revision !== null;
  const [rows, setRows] = useState<Row[]>(() => active.programme.requirements.map(toRow));
  const [open, setOpen] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState('minAU');
  const parsed = useMemo(() => rows.map(parse), [rows]);
  const ids = rows.map((r) => r.id.trim());
  const dup = (i: number) => ids.filter((x) => x === ids[i]).length > 1;
  const bad = parsed.some((p, i) => p.problems.length > 0 || dup(i));
  const changed = JSON.stringify(rows.map((r) => [r.id, r.template, r.label, safeJson(r.json)])) !== JSON.stringify(active.programme.requirements.map((r) => [r.id, r.template, r.label ?? '', r.params]));
  const notes = active.programme.notes;

  const set = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  async function save() {
    const list = parsed.flatMap((p) => (p.instance ? [p.instance] : []));
    try {
      await editor.saveEdit(active.record.id, { requirements: list });
      reloadAfterSetup(null);
    } catch (e) {
      setError(message(e));
    }
  }

  return (
    <>
      <section className="card">
        <h2>Requirements</h2>
        <p className="hint">
          What your plan is checked against. Each one is a kind of requirement (a template) with its settings. Changes are saved as a new version of the programme, so the earlier one can be restored. Every number here can be changed.
        </p>
        {!stored && <div className="alert alert-warn">The programme in use ships with the app and is not stored, so its requirements cannot be edited here. Import your curriculum files first (Settings → Programme).</div>}
        {error && <div className="alert alert-bad" role="alert">{error}</div>}
        <div className="table-wrap">
          <table className="compact">
            <thead><tr><th>Requirement</th><th /></tr></thead>
            <tbody>
              {rows.map((r, i) => {
                const p = parsed[i]!;
                const t = registry.get(r.template);
                const summary = p.instance && p.problems.length === 0 && t ? t.describe(p.instance.params) : '';
                return (
                  <tr key={r.key} className="req-row">
                    <td>
                      <b>{r.label || r.id}</b> <span className="pill">{t?.label ?? r.template}</span>
                      {summary && <div className="hint">{summary}</div>}
                      {p.problems.map((m, j) => <div key={j} className="req-problem">{m}</div>)}
                      {dup(i) && <div className="req-problem">Another requirement has this id.</div>}
                      {open === r.key && (
                        <div style={{ marginTop: 8 }}>
                          <label className="dlg-field">Name shown<input value={r.label} onChange={(e) => set(r.key, { label: e.target.value })} disabled={!stored} /></label>
                          <label className="dlg-field">Id<input value={r.id} onChange={(e) => set(r.key, { id: e.target.value })} disabled={!stored} /></label>
                          <label className="dlg-field">Settings (JSON)<textarea className="req-json" spellCheck={false} value={r.json} onChange={(e) => set(r.key, { json: e.target.value })} disabled={!stored} aria-label={`Settings of ${r.label || r.id}`} /></label>
                        </div>
                      )}
                    </td>
                    <td className="nowrap">
                      <button className="btn btn-sm" onClick={() => setOpen(open === r.key ? null : r.key)}>{open === r.key ? 'Close' : 'Edit'}</button>{' '}
                      {stored && <button className="btn btn-sm" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} aria-label={`Delete ${r.label || r.id}`}>Delete</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {stored && (
          <>
            <div className="row" style={{ marginTop: 12 }}>
              <select value={adding} onChange={(e) => setAdding(e.target.value)} aria-label="Kind of requirement to add">
                {registry.all().map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
              <button
                className="btn btn-sm"
                onClick={() => {
                  const base = adding;
                  let n = 1;
                  while (rows.some((r) => r.id === `${base}-${n}`)) n++;
                  const row = toRow({ id: `${base}-${n}`, template: base, label: registry.get(base)?.label ?? base, params: EXAMPLES[base] ?? {} });
                  setRows((rs) => [...rs, row]);
                  setOpen(row.key);
                }}
              >
                ＋ Add a requirement
              </button>
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn btn-primary" disabled={!changed || bad} onClick={() => void save()}>Save as a new version</button>
              {changed && <button className="btn" onClick={() => { setRows(active.programme.requirements.map(toRow)); setOpen(null); }}>Discard changes</button>}
              {bad && <span className="hint">Fix the highlighted requirements to save.</span>}
            </div>
          </>
        )}
      </section>

      {(notes.curriculum.length > 0 || notes.mpeList.length > 0) && (
        <section className="card">
          <h2>Notes from the curriculum files</h2>
          <p className="hint">The wording the files used, for checking the requirements above against.</p>
          <details>
            <summary>Show {notes.curriculum.length + notes.mpeList.length} notes</summary>
            <ul className="plain">
              {[...notes.curriculum, ...notes.mpeList].map((l, i) => <li key={i}>{l}</li>)}
            </ul>
          </details>
        </section>
      )}
    </>
  );
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}
