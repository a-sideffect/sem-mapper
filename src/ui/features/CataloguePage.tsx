import { useEffect, useMemo, useState } from 'react';
import type { BucketDef, ModuleDef, Offering } from '../../domain/model';
import { useAppData } from '../AppData';
import { PrereqDialog } from '../components/PrereqDialog';
import { programme, services } from '../services';

function offeringLabel(o: Offering): string {
  if (o.s1 === 'unknown') return '—';
  if (o.s1 === 'no' && o.s2 === 'no') return 'Not offered';
  const parts: string[] = [];
  if (o.s1 === 'yes') parts.push('S1');
  if (o.s2 === 'yes') parts.push('S2');
  if (o.s1 === 'tbc') parts.push('S1?');
  if (o.s2 === 'tbc') parts.push('S2?');
  return parts.join(' + ');
}

function listLabel(m: ModuleDef, inPlanManual: boolean): string {
  if (m.source === 'manual') return inPlanManual ? 'Typed in by you' : 'Added to the programme';
  if (m.source === 'ce-curriculum') return m.sheetType ?? 'Curriculum';
  if (m.specialisations.length === 0) return 'Other MPE';
  return 'MPE: ' + m.specialisations.map((id) => programme.specialisations.find((s) => s.id === id)?.name ?? id).join(', ');
}

function BucketCards({ buckets }: { buckets: BucketDef[] }) {
  return (
    <div className="buckets">
      {buckets.map((b) => (
        <div className="bucket" key={b.id}>
          <b>{b.requiredAU} AU</b>
          <span>{b.label}</span>
          {b.children && (
            <ul className="plain">
              {b.children.map((c) => (
                <li key={c.id}>
                  {c.label}: {c.requiredAU}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}

export function CataloguePage() {
  const [modules, setModules] = useState<ModuleDef[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('all');
  const { plan, refresh } = useAppData();
  const revision = plan?.revision ?? null;
  const planManual = useMemo(() => new Set((plan?.plan.manualModules ?? []).map((x) => x.code)), [plan]);
  const [prereqCode, setPrereqCode] = useState<string | null>(null);

  async function removeManual(code: string) {
    if (!plan || !window.confirm(`Remove ${code} from your catalogue? Modules already in your plan stay where they are.`)) return;
    try {
      await services.planner.removeManualModule(plan, code);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    await refresh();
  }

  useEffect(() => {
    let alive = true;
    services.catalogue
      .load()
      .then((list) => {
        if (!alive) return;
        setModules(list);
        setError(null);
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, [revision]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (modules ?? []).filter((m) => {
      if (group === 'manual' && m.source !== 'manual') return false;
      if (group === 'curriculum' && m.source !== 'ce-curriculum') return false;
      if (group === 'mpe' && !m.mpeList) return false;
      if (group !== 'all' && group !== 'curriculum' && group !== 'mpe' && group !== 'manual') {
        if (group === 'other') {
          if (!(m.mpeList && m.specialisations.length === 0)) return false;
        } else if (!m.specialisations.includes(group)) return false;
      }
      return !q || m.code.toLowerCase().includes(q) || m.title.toLowerCase().includes(q);
    });
  }, [modules, query, group]);

  return (
    <>
      <section className="card">
        <h2>
          {programme.name} {programme.cohort}: {programme.totalAU} AU
        </h2>
        <p className="hint">
          {programme.source.files.length > 0
            ? `Extracted from ${programme.source.files.join(' and ')}${programme.source.lastUpdated ? ` (sheets last updated ${programme.source.lastUpdated})` : ''}. `
            : 'Made by hand. '}
          Offerings and prerequisites are indicative only.
        </p>
        <BucketCards buckets={programme.buckets} />
      </section>

      <section className="card">
        <h2>Module catalogue</h2>
        {error && <div className="alert alert-bad">{error}</div>}
        <div className="row">
          <input
            type="search"
            placeholder="Search code or title"
            aria-label="Search modules"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select aria-label="Filter by list" value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="all">All modules</option>
            <option value="curriculum">Curriculum (Core / ICC)</option>
            <option value="mpe">All MPE-list modules</option>
            {programme.specialisations.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
            <option value="other">Other MPEs</option>
            <option value="manual">Typed in by you</option>
          </select>
          <span className="hint">
            {modules ? `${shown.length} of ${modules.length} modules` : 'Loading…'}
          </span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Title</th>
                <th className="num">AU</th>
                <th>List / type</th>
                <th>Offering</th>
                <th>Prerequisite (raw)</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((m) => (
                <tr key={m.code}>
                  <td className="code">{m.code}</td>
                  <td>{m.title}</td>
                  <td className="num">{m.au}</td>
                  <td>{listLabel(m, planManual.has(m.code))}</td>
                  <td>{offeringLabel(m.offering)}</td>
                  <td>
                    {m.prereq.raw || 'Nil'}{' '}
                    <button className="link-btn" onClick={() => setPrereqCode(m.code)}>Details</button>
                    {planManual.has(m.code) && (
                      <>
                        {' '}
                        <button className="link-btn" onClick={() => void removeManual(m.code)}>Remove</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {prereqCode && <PrereqDialog code={prereqCode} onClose={() => setPrereqCode(null)} />}
    </>
  );
}
