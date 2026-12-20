import { honoursRules } from '../../domain/honours';
import type { Settings } from '../../domain/model';
import { Icon } from '../components/Icon';
import { Menu } from '../components/Menu';
import { Modal } from '../components/Modal';
import { useCallback, useEffect, useState } from 'react';
import type { ComparisonColumn, ScenarioInfo } from '../../app/services/ScenarioService';
import { errorMessage, fmtAU, fmtGpa } from '../format';
import { useAppData } from '../AppData';
import { programme, services } from '../services';

const msg = errorMessage;
const fmt = fmtGpa;
const au = fmtAU;
const when = (iso: string) => iso.replace('T', ' ').slice(0, 16);

type Row = { label: string; cells: string[]; indent?: number; bad?: boolean[] };

/** One row per thing compared; a cell that differs from the first column is highlighted. */
function rowsFor(cols: ComparisonColumn[], settings: Settings): Row[] {
  const rows: Row[] = [];
  rows.push({ label: 'Graduation semester', cells: cols.map((c) => (c.graduation ? `${c.graduation.label}${c.graduation.delayed ? ' (delays graduation)' : ''}` : 'Nothing planned')) });
  rows.push({ label: 'AU planned (earned)', cells: cols.map((c) => `${au(c.totalPlanned)} (${au(c.totalEarned)}) of ${c.totalRequired}`) });
  const ids = cols[0]?.buckets.map((b) => ({ id: b.id, label: b.label, depth: b.depth })) ?? [];
  for (const b of ids) {
    const at = cols.map((c) => c.buckets.find((x) => x.id === b.id));
    rows.push({
      label: b.label,
      indent: b.depth,
      cells: at.map((x) => (x ? `${au(x.planned)} / ${au(x.required)}${x.shortfall > 0 ? ` (${au(x.shortfall)} short)` : ''}` : '—')),
      bad: at.map((x) => (x ? x.shortfall > 0 : false)),
    });
  }
  rows.push({ label: 'Requirements not met', cells: cols.map((c) => String(c.hardShortfalls)), bad: cols.map((c) => c.hardShortfalls > 0) });
  rows.push({ label: 'CGPA now', cells: cols.map((c) => fmt(c.cgpa.now)) });
  rows.push({ label: 'CGPA with expected grades', cells: cols.map((c) => fmt(c.cgpa.projected)) });
  rows.push({ label: 'CGPA best / worst case', cells: cols.map((c) => `${fmt(c.cgpa.best)} / ${fmt(c.cgpa.worst)}`) });
  rows.push({ label: 'Class (expected grades)', cells: cols.map((c) => c.classes.projected ?? '—') });
  rows.push({ label: 'Class best / worst', cells: cols.map((c) => `${c.classes.best ?? '—'} / ${c.classes.worst ?? '—'}`) });
  rows.push({ label: `${honoursRules(programme, settings).distinctionName} (expected / best)`, cells: cols.map((c) => `${c.highestDistinction.projected === 'unknown' ? 'not decided' : c.highestDistinction.projected} / ${c.highestDistinction.best === 'unknown' ? 'not decided' : c.highestDistinction.best}`) });
  rows.push({ label: 'Specialisations counted', cells: cols.map((c) => (c.specialisations.names.length > 0 ? `${c.specialisations.names.join(' + ')}${c.specialisations.chosen ? ' (your choice)' : ' (suggested)'}` : 'none yet')) });
  rows.push({ label: 'Graduation check', cells: cols.map((c) => `${c.check.ready ? 'Ready' : 'Not ready'}, ${c.check.warn} warning${c.check.warn === 1 ? '' : 's'}`), bad: cols.map((c) => !c.check.ready) });
  return rows;
}

function CompareTable({ cols, settings }: { cols: ComparisonColumn[]; settings: Settings }) {
  const rows = rowsFor(cols, settings);
  return (
    <div className="table-wrap">
      <table className="compare">
        <thead>
          <tr><th></th>{cols.map((c) => <th key={c.key}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <th scope="row" style={{ paddingLeft: 10 + (r.indent ?? 0) * 14 }}>{r.label}</th>
              {r.cells.map((cell, i) => (
                <td key={i} className={`${i > 0 && cell !== r.cells[0] ? 'cell-diff' : ''} ${r.bad?.[i] ? 'text-bad' : ''}`}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Save the working plan as scenarios, manage them, and compare them side by side. */
export function ScenariosPage({ goPlanner }: { goPlanner(): void }) {
  const { ready, plan, settings, refresh } = useAppData();
  const [list, setList] = useState<ScenarioInfo[]>([]);
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [cols, setCols] = useState<ComparisonColumn[] | null>(null);
  const [adopting, setAdopting] = useState<ScenarioInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const [items, bad] = await Promise.all([services.scenarios.list(), services.scenarios.listUnreadable()]);
      setList(items);
      setUnreadable(bad);
    } catch (e) {
      setError(msg(e));
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  async function act(f: () => Promise<string | void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const n = await f();
      if (n) setNotice(n);
      await reload();
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  }

  if (!ready) return <p className="hint">Loading…</p>;
  if (!plan) {
    return (
      <section className="card">
        <h2>Scenarios</h2>
        <p className="hint">Build a plan first. Then you can save copies of it as scenarios and compare them.</p>
        <div className="row" style={{ marginTop: 10 }}><button className="btn btn-primary" onClick={goPlanner}>Go to the Planner</button></div>
      </section>
    );
  }

  const toggle = (key: string) => setSelected((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const current = plan;

  async function compare() {
    setBusy(true);
    setError(null);
    try {
      const entries: { key: string; label: string; plan: typeof current.plan }[] = [];
      if (selected.has('main')) entries.push({ key: 'main', label: `Working plan (${current.plan.name})`, plan: current.plan });
      for (const s of list) if (selected.has(s.id)) entries.push({ key: s.id, label: s.name, plan: await services.scenarios.get(s.id) });
      setCols(await services.scenarios.compare(entries, settings.effective));
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  }

  const adopt = (s: ScenarioInfo, keepCurrent: boolean) => {
    setAdopting(null);
    void act(async () => {
      await services.scenarios.adopt(s.id, await services.plans.load(), keepCurrent);
      await refresh();
      return `"${s.name}" is now your working plan.`;
    });
  };

  return (
    <>
      <section className="page-head" data-tour="scenarios">
        <div className="page-head-text">
          <h2 className="page-title">Scenarios</h2>
          <p className="hint">
            Save copies of your plan to try “what if” alternatives side by side. To change a saved copy, make it the working plan.
          </p>
        </div>
        <button
          className="btn btn-primary"
          disabled={busy}
          onClick={() => void act(async () => { const info = await services.scenarios.saveAs(null, current.plan, 'main'); return `Saved a copy of your working plan as ${info.name}.`; })}
        >
          <Icon name="plus" size={16} />
          Save a copy of my plan
        </button>
      </section>
      <div className="stack-alerts">
        {error && <div className="alert alert-bad" style={{ marginTop: 10 }} role="alert">{error}</div>}
        {unreadable.length > 0 && (
          <div className="alert alert-bad" style={{ marginTop: 10 }} role="alert">
            {unreadable.length} scenario file{unreadable.length === 1 ? '' : 's'} could not be read ({unreadable.join(', ')}).
          </div>
        )}
        {notice && <div className="alert alert-ok" style={{ marginTop: 10 }} role="status">{notice}</div>}
      </div>

      <section className="card">
        <h2>Your plans</h2>
        <ul className="plain scenario-list">
          <li>
            <label className="check"><input type="checkbox" aria-label="Compare the working plan" checked={selected.has('main')} onChange={() => toggle('main')} /> <b>Working plan: {current.plan.name}</b></label>
            <div className="hint">The plan you edit in the Planner.</div>
          </li>
          {list.length === 0 && <li className="hint">No scenarios yet.</li>}
          {list.map((s) => (
            <li key={s.id}>
              <label className="check"><input type="checkbox" aria-label={`Compare ${s.name}`} checked={selected.has(s.id)} onChange={() => toggle(s.id)} /> <b>{s.name}</b></label>
              <div className="hint">
                Saved {when(s.updatedAt)} · {au(s.plannedAU)} AU · ends {s.graduation ? s.graduation.label : 'with nothing planned'}{s.graduation?.delayed ? ' (delays graduation)' : ''}
                {s.basedOn ? ` · copied from ${s.basedOn === 'main' ? 'the working plan' : (list.find((x) => x.id === s.basedOn)?.name ?? 'a scenario')}` : ''}
              </div>
              <div className="row scenario-actions">
                <button className="btn btn-sm" disabled={busy} onClick={() => setAdopting(s)}>Make it the working plan</button>
                <Menu
                  label={`More for ${s.name}`}
                  items={[
                    { label: 'Duplicate', disabled: busy, onSelect: () => void act(async () => { const info = await services.scenarios.duplicate(s.id); return `Duplicated as ${info.name}.`; }) },
                    { label: 'Rename…', disabled: busy, onSelect: () => void act(async () => { const n = window.prompt('New name:', s.name); if (n === null) return; await services.scenarios.rename(s.id, n); }) },
                    { kind: 'separator' },
                    { label: 'Delete', danger: true, disabled: busy, onSelect: () => void act(async () => { if (!window.confirm(`Delete "${s.name}"? Its last version is kept as a backup file.`)) return; await services.scenarios.remove(s.id); setSelected((x) => { const n = new Set(x); n.delete(s.id); return n; }); setCols(null); return 'Deleted.'; }) },
                  ]}
                />
              </div>
            </li>
          ))}
        </ul>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn" disabled={busy || selected.size < 2} onClick={() => void compare()}>Compare {selected.size >= 2 ? `${selected.size} plans` : 'selected plans'}</button>
          {selected.size < 2 && <span className="hint">Tick at least two plans to compare.</span>}
        </div>
      </section>

      {cols && (
        <section className="card">
          <h2>Side by side</h2>
          <p className="hint">Cells that differ from the first column are highlighted. Figures use the same rules as the Audit and Graduation tabs.</p>
          <CompareTable cols={cols} settings={settings.effective} />
        </section>
      )}
      {adopting && (
        <Modal
          title={`Switch to "${adopting.name}"?`}
          onClose={() => setAdopting(null)}
          footer={
            <>
              <button type="button" className="btn btn-quiet" onClick={() => setAdopting(null)}>Cancel</button>
              <button type="button" className="btn" disabled={busy} onClick={() => adopt(adopting, false)}>Replace without saving copy</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => adopt(adopting, true)}>Save a copy first &amp; switch</button>
            </>
          }
        >
          <p>
            This makes <b>{adopting.name}</b> the plan you edit in the Planner. You can save your current working plan (<b>{current.plan.name}</b>) as a new scenario first so you can come back to it easily.
          </p>
        </Modal>
      )}
    </>
  );
}
