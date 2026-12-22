import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ImportAnalysis } from '../../../app/services/ProgrammeImportService';
import type { ImportDraft, ReviewDecisions, ReviewItem } from '../../../domain/import';
import type { ModuleType, ProgrammeRecord } from '../../../domain/model';
import type { ChangeItem } from '../../../domain/programme';
import { importer, message } from '../../setup';

/**
 * Import a programme from files: choose, review, then save. Reading and reviewing save nothing. A file for a cohort that is
 * already stored is never written over it: it is shown as changes, each with its own checkbox, and becomes a new version with
 * only the accepted ones. A file for another cohort is a different programme.
 */

interface Props {
  /** Codes of the modules in the plan, to mark the changes that touch it. */
  planCodes?: ReadonlySet<string>;
  onSaved(record: ProgrammeRecord, how: 'created' | 'new-version'): void;
}

const KIND_LABEL: Record<string, string> = {
  module: 'Modules',
  bucket: 'Bucket minimums',
  schedule: 'Recommended schedule',
  slot: 'Places to fill in',
  requirement: 'Requirements',
  specialisation: 'Specialisations',
  note: 'Notes',
};
const groupOf = (kind: string) => kind.split('-')[0] as string;

export function ImportFlow({ planCodes, onSaved }: Props) {
  const [drafts, setDrafts] = useState<ImportDraft[] | null>(null);
  const [readWarnings, setReadWarnings] = useState<string[]>([]);
  const [decisions, setDecisions] = useState<ReviewDecisions>({});
  const [accepted, setAccepted] = useState<Set<string> | null>(null);
  const [analysis, setAnalysis] = useState<ImportAnalysis | null>(null);
  const [changeIds, setChangeIds] = useState<Set<string>>(new Set());
  const [newerAnswer, setNewerAnswer] = useState<'newer' | 'older' | 'unsure'>('unsure');
  const [compare, setCompare] = useState<ChangeItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const inputs = await Promise.all([...files].map(async (f) => ({ fileName: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
      const r = await importer.read(inputs);
      setReadWarnings(r.warnings.map((w) => `${w.file}: ${w.warning.message}`));
      setDecisions({});
      setAccepted(null);
      setCompare(null);
      setChangeIds(new Set());
      setDrafts(r.drafts);
    } catch (e) {
      setError(message(e));
      setDrafts(null);
    } finally {
      setBusy(false);
    }
  }

  const analyse = useCallback(async () => {
    if (!drafts) return null;
    return importer.analyse(drafts, { decisions, accepted, ...(planCodes ? { planCodes } : {}) });
  }, [drafts, decisions, accepted, planCodes]);
  useEffect(() => {
    let alive = true;
    analyse()
      .then((a) => {
        if (!alive || !a) return;
        setAnalysis(a);
        setError(null);
      })
      .catch((e: unknown) => {
        if (alive) setError(message(e));
      });
    return () => {
      alive = false;
    };
  }, [analyse]);

  // when the changes arrive, tick them all only if the new file is known to be newer
  const changesKey = analysis?.changes?.map((c) => c.id).join('|') ?? '';
  useEffect(() => {
    setChangeIds(new Set(analysis?.newer === 'incoming' ? (analysis.changes ?? []).map((c) => c.id) : []));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changesKey]);

  function decide(item: ReviewItem, value: string) {
    setDecisions((d) => {
      if (item.kind === 'dash') return { ...d, dash: { ...d.dash, [item.at?.where as string]: value as 'conditional' | 'zero' | 'skip' } };
      if (item.kind === 'restriction') return { ...d, restriction: { ...d.restriction, [item.id.slice('restriction:'.length)]: value as 'apply' | 'ignore' } };
      if (item.kind === 'csl-part') return { ...d, cslCountedInPart: Number(value) };
      if (item.kind === 'unknown-type') {
        const label = item.id.slice('unknown-type:'.length);
        const type = (Object.values(analysis?.assembled.programme?.typeMap ?? {}).find((t) => t.bucketId === value)?.type ?? 'General') as ModuleType;
        return { ...d, types: { ...d.types, [label]: { type, bucketId: value || null } } };
      }
      return d;
    });
  }

  async function run<T>(f: () => Promise<T>) {
    setBusy(true);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  const a = analysis;
  const suggestions = a?.assembled.suggestions ?? [];
  const acceptedNow = useMemo(() => accepted ?? new Set(suggestions.map((s) => s.id)), [accepted, suggestions]);
  const failedChecks = (drafts ?? []).flatMap((d) => d.checks.filter((c) => !c.ok && c.kind !== 'coverage'));
  const checkCount = (drafts ?? []).reduce((n, d) => n + d.checks.filter((c) => c.kind !== 'coverage').length, 0);
  // parts that were not read: said first, because a total that could not be checked is not a total that adds up
  const gaps = (drafts ?? []).flatMap((d) => d.checks.filter((c) => !c.ok && c.kind === 'coverage'));
  const listed = new Set([...failedChecks, ...gaps].map((c) => c.message));
  // asked for only when the files themselves do not say; the answers stay editable once given
  const scheduled = (drafts ?? []).some((d) => d.semesters.length > 0);
  const askCohort = scheduled && !(drafts ?? []).some((d) => d.meta.cohort);
  const askName = scheduled && !(drafts ?? []).some((d) => d.meta.code) && !(drafts ?? []).find((d) => d.semesters.length > 0)?.meta.name;
  const flags = (drafts ?? []).flatMap((d) => d.flags).filter((f) => f.severity !== 'info' && !listed.has(f.message));

  return (
    <div className="import-flow">
      <section className="card">
        <h2>1. Choose your curriculum files</h2>
        <p className="hint">
          Excel (.xlsx) or PDF files with a text layer. You can choose several at once, for example a curriculum and its MPE or specialisation list. Nothing is saved
          until you confirm, and the files never leave this computer.
        </p>
        <label className="btn btn-primary file-label">
          {drafts ? 'Choose other files' : 'Choose files'}
          <input
            type="file"
            multiple
            accept=".xlsx,.xlsm,.pdf"
            onChange={(e) => {
              void onFiles(e.target.files);
              e.target.value = '';
            }}
            aria-label="Curriculum files"
          />
        </label>
        {busy && !drafts && <span className="hint" style={{ marginLeft: 10 }}>Reading…</span>}
        {error && <div className="alert alert-bad" role="alert" style={{ marginTop: 10 }}>{error}</div>}
        {readWarnings.length > 0 && <ul className="plain">{readWarnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
      </section>

      {drafts && a && (
        <>
          <section className="card">
            <h2>2. What was found</h2>
            <div className="table-wrap">
              <table>
                <thead><tr><th>File</th><th>Programme</th><th>Cohort</th><th>Last updated</th><th>Contents</th></tr></thead>
                <tbody>
                  {drafts.map((d, i) => (
                    <tr key={i}>
                      <td>{d.file}{d.sheet ? ` (${d.sheet})` : ''}</td>
                      <td>{d.meta.name ?? d.meta.code ?? '?'}</td>
                      <td>{d.meta.cohort ?? '?'}{d.meta.cohortSource === 'sheet-name' ? ' (from the sheet name)' : ''}</td>
                      <td>{d.meta.lastUpdated ?? 'none'}</td>
                      <td>{[d.semesters.length > 0 ? `${d.semesters.length} semesters` : '', d.lists.length > 0 ? `${d.lists.length} module lists` : '', d.meta.restricted ? 'marked Restricted' : ''].filter(Boolean).join(', ') || 'nothing recognised'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {a.restricted && <div className="alert alert-warn small" style={{ marginTop: 10 }}>A file is marked "Classification: Restricted". Be careful about sharing a programme made from it.</div>}
            {a.assembled.problems.length > 0 && <div className="alert alert-bad" role="alert" style={{ marginTop: 10 }}>{a.assembled.problems.map((p, i) => <div key={i}>{p}</div>)}</div>}
            {askName && (
              <div className="setting">
                <label htmlFor="import-name">Programme name</label>
                <input id="import-name" type="text" value={decisions.name ?? ''} placeholder="Civil Engineering" onChange={(e) => { const name = e.target.value; setDecisions((d) => ({ ...d, name })); }} />
              </div>
            )}
            {askCohort && (
              <div className="setting">
                <label htmlFor="import-cohort">Cohort (the year you were admitted)</label>
                <input id="import-cohort" type="text" value={decisions.cohort ?? ''} placeholder="AY2026" onChange={(e) => { const cohort = e.target.value; setDecisions((d) => ({ ...d, cohort })); }} />
              </div>
            )}
            {gaps.length > 0 && (
              <div className="alert alert-warn" role="status" style={{ marginTop: 10 }}>
                <b>Some of this file was not read.</b> Anything that depends on these parts has not been checked:
                <ul className="plain">{gaps.map((c, i) => <li key={i}>{c.message}{c.at && <span className="hint"> ({c.at.where})</span>}</li>)}</ul>
              </div>
            )}
            <p style={{ marginTop: 10 }} className={failedChecks.length > 0 ? 'text-bad' : gaps.length > 0 || checkCount === 0 ? 'hint' : 'text-ok'}>
              {checkCount === 0 ? 'There are no totals in the files to check.' : failedChecks.length === 0 ? (gaps.length > 0 ? `The ${checkCount} totals that could be checked add up.` : `✓ Every expected part was read, and all ${checkCount} checks of its totals pass.`) : `✗ ${failedChecks.length} of ${checkCount} checks fail. Either the file's own totals are wrong or a table was misread. Compare these places with the file:`}
            </p>
            {failedChecks.length > 0 && <ul className="plain">{failedChecks.map((c, i) => <li key={i}>{c.message} <span className="hint">({c.at?.where})</span></li>)}</ul>}
            {flags.length > 0 && (
              <details style={{ marginTop: 8 }}>
                <summary>{flags.length} notes about how the files were read</summary>
                <ul className="plain">{flags.map((f, i) => <li key={i}><b>{f.severity === 'error' ? 'Check: ' : ''}</b>{f.message} {f.at && <span className="hint">({f.at.where})</span>}</li>)}</ul>
              </details>
            )}
          </section>

          {a.assembled.items.length > 0 && (
            <section className="card">
              <h2>3. Decisions for you</h2>
              <p className="hint">Each has a suggested answer. Change it if it is wrong for you.</p>
              {a.assembled.items.map((it) => (
                <div className="setting" key={it.id}>
                  <div>{it.message} {it.at && <span className="hint">({it.at.where})</span>}</div>
                  {it.options.length > 0 && (
                    <select aria-label={it.message} value={it.chosen} onChange={(e) => decide(it, e.target.value)}>
                      {it.chosen === '' && <option value="">Choose…</option>}
                      {it.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  )}
                </div>
              ))}
            </section>
          )}

          {suggestions.length > 0 && (
            <section className="card">
              <h2>4. Requirements</h2>
              <p className="hint">The rules your programme is checked against. Untick one you do not want. You can change any of them later in Settings → Requirements.</p>
              {suggestions.map((s) => (
                <label className="check suggestion" key={s.id}>
                  <input type="checkbox" checked={acceptedNow.has(s.id)} onChange={(e) => { const next = new Set(acceptedNow); if (e.target.checked) next.add(s.id); else next.delete(s.id); setAccepted(next); }} />
                  <span>
                    <b>{s.instance.label ?? s.id}</b> <span className="pill">{s.basis === 'document' ? 'from the file' : 'from your rules: confirm'}</span>
                    <span className="hint block">{s.why}</span>
                    {s.sentences.slice(0, 2).map((t, i) => <span key={i} className="hint block quote">"{t.length > 160 ? `${t.slice(0, 160)}…` : t}"</span>)}
                  </span>
                </label>
              ))}
            </section>
          )}

          <section className="card">
            <h2>5. Save</h2>
            {a.relation.kind === 'new' && a.assembled.programme && (
              <>
                <p>This is a <b>new programme</b>: {a.assembled.programme.name} {a.assembled.programme.cohort}, {a.assembled.programme.totalAU} AU, {a.assembled.modules.length} modules.</p>
                <button className="btn btn-primary" disabled={busy || !!a.assembled.problems.length} onClick={() => void run(async () => onSaved(await importer.createProgramme(a, drafts), 'created'))}>Create this programme</button>
              </>
            )}
            {a.relation.kind === 'different-cohort' && a.assembled.programme && (
              <>
                <div className="alert alert-warn">You already have {a.relation.record.name} for cohort {a.relation.stored}. This file is for {a.relation.incoming}. Different cohorts are completely separate programmes: nothing is shared between them.</div>
                <div className="row" style={{ marginTop: 10 }}>
                  <button className="btn btn-primary" disabled={busy} onClick={() => void run(async () => onSaved(await importer.createProgramme(a, drafts), 'created'))}>Create a new programme for {a.relation.incoming}</button>
                  <button className="btn" disabled={busy} onClick={() => void run(async () => { if (a.relation.kind === 'different-cohort') setCompare(await importer.compareOnly(a.relation.record, drafts, planCodes ? { planCodes } : {})); })}>Compare only</button>
                </div>
                {compare && <ChangeList changes={compare} checked={null} onToggle={null} />}
              </>
            )}
            {a.relation.kind === 'same-cohort' && a.changes && (
              <>
                <div className="alert alert-info">{a.relation.record.name} {a.relation.record.cohort} is already stored. The file is never written over it: pick the changes you want, and they become a new version. The old version stays and can be restored.</div>
                {a.newer === 'ask' && (
                  <div className="setting" style={{ marginTop: 10 }}>
                    <div>One of the two has no "Last updated" date, or they are the same. Which is newer?</div>
                    <select aria-label="Which is newer" value={newerAnswer} onChange={(e) => { const v = e.target.value as typeof newerAnswer; setNewerAnswer(v); setChangeIds(new Set(v === 'newer' ? (a.changes ?? []).map((c) => c.id) : [])); }}>
                      <option value="unsure">I am not sure (nothing is ticked)</option>
                      <option value="newer">The new file is newer (tick everything)</option>
                      <option value="older">The new file is older (nothing is ticked)</option>
                    </select>
                  </div>
                )}
                {a.newer === 'incoming' && <p className="hint">The new file's "Last updated" date is later than the stored one's, so every change is ticked.</p>}
                {a.newer === 'stored' && <p className="hint">The stored version's date is later than the new file's, so nothing is ticked.</p>}
                <div className="row" style={{ margin: '10px 0' }}>
                  <button className="btn btn-sm" onClick={() => setChangeIds(new Set((a.changes ?? []).map((c) => c.id)))}>Tick all</button>
                  <button className="btn btn-sm" onClick={() => setChangeIds(new Set())}>Tick none</button>
                  <span className="hint">{changeIds.size} of {a.changes.length} ticked</span>
                </div>
                <ChangeList changes={a.changes} checked={changeIds} onToggle={(id, on) => setChangeIds((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; })} />
                <div className="row" style={{ marginTop: 12 }}>
                  <button className="btn btn-primary" disabled={busy || changeIds.size === 0} onClick={() => void run(async () => onSaved(await importer.saveChanges(a, drafts, changeIds), 'new-version'))}>Save {changeIds.size} change{changeIds.size === 1 ? '' : 's'} as a new version</button>
                </div>
              </>
            )}
            {a.relation.kind === 'same-cohort' && a.changes?.length === 0 && <p>There are no differences from the stored version.</p>}
            {!a.assembled.programme && <p className="hint">Nothing can be saved yet: see the problems above.</p>}
          </section>
        </>
      )}
    </div>
  );
}

function ChangeList({ changes, checked, onToggle }: { changes: ChangeItem[]; checked: ReadonlySet<string> | null; onToggle: ((id: string, on: boolean) => void) | null }) {
  const groups = new Map<string, ChangeItem[]>();
  for (const c of changes) groups.set(groupOf(c.kind), [...(groups.get(groupOf(c.kind)) ?? []), c]);
  if (changes.length === 0) return <p className="hint">No differences.</p>;
  return (
    <div className="changes">
      {[...groups.entries()].map(([g, items]) => (
        <details key={g} open={g !== 'note'}>
          <summary><b>{KIND_LABEL[g] ?? g}</b> <span className="hint">({items.length})</span></summary>
          {items.map((c) => (
            <label className="check change" key={c.id}>
              {onToggle && checked && <input type="checkbox" checked={checked.has(c.id)} onChange={(e) => onToggle(c.id, e.target.checked)} aria-label={c.summary} />}
              <span>
                {c.summary} {c.affectsPlan && <span className="tag-warn">affects your plan</span>}
                {(c.before !== undefined || c.after !== undefined) && (
                  <span className="hint block">
                    {c.before !== undefined && <>was: <code>{c.before.length > 140 ? `${c.before.slice(0, 140)}…` : c.before}</code> </>}
                    {c.after !== undefined && <>now: <code>{c.after.length > 140 ? `${c.after.slice(0, 140)}…` : c.after}</code></>}
                  </span>
                )}
              </span>
            </label>
          ))}
        </details>
      ))}
    </div>
  );
}
