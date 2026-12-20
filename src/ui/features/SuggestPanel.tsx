import { useState } from 'react';
import type { SuggestResult, Suggestion } from '../../domain/suggest';
import { errorMessage } from '../format';
import { useAppData } from '../AppData';
import { services } from '../services';
import { useEditor } from './planner/useEditor';

const msg = errorMessage;

/**
 * Proposes modules for the gaps in the plan. Nothing is added until the student ticks suggestions and presses Add: finding
 * suggestions never changes the plan.
 */
export function SuggestPanel({ editor: sharedEditor }: { editor?: ReturnType<typeof useEditor> } = {}) {
  const { plan, settings } = useAppData();
  const localEditor = useEditor();
  const editor = sharedEditor ?? localEditor;
  const [result, setResult] = useState<SuggestResult | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [working, setWorking] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!plan) return null;

  async function find() {
    if (!plan) return;
    setWorking(true);
    setError(null);
    setNotice(null);
    try {
      const r = await services.suggest.find(plan.plan, settings.effective);
      setResult(r);
      setShowAll(false);
      setPicked(new Set());
    } catch (e) {
      setError(msg(e));
    } finally {
      setWorking(false);
    }
  }

  const SHOWN = 3;
  const visible = result ? (showAll ? result.suggestions : result.suggestions.slice(0, SHOWN)) : [];
  const hidden = result ? result.suggestions.length - visible.length : 0;
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function apply() {
    if (!result) return;
    const chosen: Suggestion[] = result.suggestions.filter((s) => picked.has(s.id));
    if (chosen.length === 0) return;
    if (!window.confirm(`Add ${chosen.length} module${chosen.length === 1 ? '' : 's'} to your plan as planned modules? The plan is saved with a backup of the previous version.`)) return;
    let summary = '';
    const err = await editor.run(async (cur) => {
      const r = await services.suggest.apply(cur as NonNullable<typeof cur>, chosen);
      summary = `Added ${r.applied} module${r.applied === 1 ? '' : 's'}.` + (r.skipped.length ? ` Skipped: ${r.skipped.join(' ')}` : '');
      return r.saved;
    });
    if (!err) {
      setNotice(summary);
      setResult(null);
      setPicked(new Set());
    }
  }

  return (
    <section className="card">
      <h2>Suggestions to fill the gaps</h2>
      <p className="hint">
        Finds modules for the places your plan is still missing: Core and ICC modules you have not planned, MPEs for empty places (leaning toward the specialisations you chose, or
        the closest ones), and BDE. Each is placed in a semester where it is offered, its prerequisites are not unmet and the AU limit holds. <b>Nothing is added until you
        approve it.</b>
      </p>
      <div className="row" style={{ marginTop: 10 }}>
        <button className={result ? 'btn' : 'btn btn-primary'} disabled={working || editor.busy} onClick={() => void find()}>{working ? 'Looking…' : result ? 'Look again' : 'Find suggestions'}</button>
        {result && result.suggestions.length > 0 && (
          <>
            <button className="btn btn-sm" onClick={() => setPicked(new Set(visible.map((s) => s.id)))}>Tick {showAll || result.suggestions.length <= SHOWN ? 'all' : 'these'}</button>
            <button className="btn btn-sm" onClick={() => setPicked(new Set())}>Untick all</button>
            <button className="btn btn-sm btn-primary" disabled={picked.size === 0 || editor.busy} onClick={() => void apply()}>Add {picked.size} selected</button>
          </>
        )}
      </div>
      {error && <div className="alert alert-bad" style={{ marginTop: 10 }}>{error}</div>}
      {editor.error && <div className="alert alert-bad" style={{ marginTop: 10 }}>{editor.error}</div>}
      {notice && <div className="alert alert-ok" style={{ marginTop: 10 }} role="status">{notice}</div>}
      {result && result.notes.map((n, i) => <div className="alert alert-info small" style={{ marginTop: 10 }} key={i}>{n}</div>)}
      {result && result.suggestions.length === 0 && <div className="alert alert-info" style={{ marginTop: 10 }}>Nothing to suggest: the plan has no gap that a module in the catalogue can fill.</div>}
      {result && result.suggestions.length > 0 && (
        <ul className="plain suggest-list" aria-label="Suggestions">
          {visible.map((s) => (
            <li key={s.id}>
              <label className="check suggest-row">
                <input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} aria-label={`Add ${s.code}`} />
                <span>
                  <b>{s.code}</b> {s.title} <span className="pill">{s.au} AU</span> <span className="pill">{s.purpose}</span>
                  <span className="hint"> → {s.termLabel}{s.fillsModuleId ? ' (fills the empty place)' : ''}{s.exchange ? ' (on exchange, as an equivalent)' : ''}</span>
                  {s.reasons.map((r, i) => <div className="hint" key={i}>{r}</div>)}
                  {s.cautions.map((c, i) => <div className="text-warn small" key={i}>⚠ {c}</div>)}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {result && result.suggestions.length > SHOWN && (
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn btn-sm" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Show only the next three' : `Show all ${result.suggestions.length} suggestions`}</button>
          {!showAll && <span className="hint">{hidden} more not shown.</span>}
        </div>
      )}
      {result && result.unresolved.length > 0 && (
        <div className="alert alert-warn small" style={{ marginTop: 10 }}>
          <b>No suggestion for:</b>
          <ul className="plain">{result.unresolved.map((u, i) => <li key={i}>{u}</li>)}</ul>
        </div>
      )}
    </section>
  );
}
