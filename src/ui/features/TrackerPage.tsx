import { useEffect, useMemo, useRef, useState } from 'react';
import type { FgoOptimization } from '../../domain/gpa';
import type { Plan, PlanModule, Term } from '../../domain/model';
import type { GpaSummary } from '../../app/services/GpaService';
import { useAppData } from '../AppData';
import { LineChart } from '../components/LineChart';
import { Modal } from '../components/Modal';
import { services } from '../services';

const fmt = (n: number | null | undefined) => (n === null || n === undefined || Number.isNaN(n) ? '—' : n.toFixed(2));
const parseNum = (s: string): number | null => {
  const n = parseFloat(s);
  return Number.isNaN(n) ? null : n;
};
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function StatCards({ summary }: { summary: GpaSummary }) {
  return (
    <div className="stats-grid" data-tour="gpa">
      <div className="card stat">
        <div className="stat-label">Current CGPA</div>
        <div className="stat-value">{fmt(summary.cgpa)}</div>
      </div>
      <div className="card stat">
        <div className="stat-label">Graded AUs completed</div>
        <div className="stat-value">{summary.overall.au}</div>
      </div>
      {summary.fgo.map((u) => {
        const pct = Math.min(100, (u.usedAU / u.allowance.capAU) * 100);
        return (
          <div className="card stat" key={u.allowance.id}>
            <div className="stat-label">{u.allowance.label}</div>
            <div className={`stat-value ${u.overCap ? 'text-bad' : ''}`}>
              {u.usedAU} / {u.allowance.capAU} AU
            </div>
            <div className="progress">
              <div className={`progress-fill ${u.overCap ? 'bad' : ''}`} style={{ width: `${pct}%` }} />
            </div>
            {u.overCap && <div className="alert alert-bad small">⚠ Limit exceeded</div>}
          </div>
        );
      })}
    </div>
  );
}

function Estimator({ plan }: { plan: Plan }) {
  const { plan: loaded, refresh } = useAppData();
  const [target, setTarget] = useState(plan.gpa.targetCGPA === null ? '' : String(plan.gpa.targetCGPA));
  const [remaining, setRemaining] = useState(plan.gpa.remainingAU === null ? '' : String(plan.gpa.remainingAU));
  const [saveError, setSaveError] = useState<string | null>(null);
  const latest = useRef(loaded);
  latest.current = loaded;

  const t = parseNum(target);
  const r = parseNum(remaining);
  const { required, outcome } = services.gpa.estimate(plan, t, r);

  // Save a moment after typing stops, so the two fields never lose focus.
  useEffect(() => {
    const cur = latest.current;
    if (!cur || (cur.plan.gpa.targetCGPA === t && cur.plan.gpa.remainingAU === r)) return;
    const timer = setTimeout(() => {
      const now = latest.current;
      if (!now) return;
      services.gpa
        .setEstimator(now, t, r)
        .then(() => refresh())
        .then(() => setSaveError(null))
        .catch((e: unknown) => setSaveError(msg(e)));
    }, 600);
    return () => clearTimeout(timer);
  }, [t, r, refresh]);

  return (
    <div className="card">
      <h2>🎯 Target CGPA estimator</h2>
      <div className="form-row">
        <label>
          Target CGPA
          <input type="number" min={0} max={5} step={0.01} value={target} onChange={(e) => setTarget(e.target.value)} />
        </label>
        <label>
          Remaining graded AUs
          <input type="number" min={0} step={0.5} value={remaining} onChange={(e) => setRemaining(e.target.value)} />
        </label>
      </div>
      {outcome.kind === 'incomplete' && <p className="hint">Enter your target CGPA and remaining graded AUs to see the pace you need.</p>}
      {outcome.kind === 'impossible' && (
        <div className="alert alert-bad">
          ⚠ Mathematically impossible: you would need to average <strong>{required?.toFixed(2)}</strong>, which exceeds the maximum grade point of 5.00.
        </div>
      )}
      {outcome.kind === 'secured' && (
        <div className="alert alert-ok">🎉 You have already secured this target CGPA: any passing average from here keeps you there.</div>
      )}
      {outcome.kind === 'needed' && (
        <div className="alert alert-info">
          You need to average <strong>{outcome.required.toFixed(2)}</strong> GPA across your remaining <strong>{remaining}</strong> AUs to reach a{' '}
          <strong>{t?.toFixed(2)}</strong> CGPA.
        </div>
      )}
      {saveError && <div className="alert alert-bad small">{saveError}</div>}
    </div>
  );
}

function moduleNotes(m: PlanModule, summary: GpaSummary): { text: string; kind: 'info' | 'warn' }[] {
  const notes: { text: string; kind: 'info' | 'warn' }[] = [];
  if (summary.retakes.retakeIds.has(m.id)) notes.push({ text: '↻ Retake', kind: 'info' });
  const effect = summary.retakes.superseded.get(m.id);
  if (effect === 'failed-to-fgo') notes.push({ text: 'F replaced by a retake: dropped from CGPA, AU charged to FGO', kind: 'warn' });
  if (effect === 'medical') notes.push({ text: 'MC then retaken: not counted', kind: 'info' });
  if (effect === 'kept') notes.push({ text: 'Retaken after passing: both attempts count (no rule for this)', kind: 'warn' });
  if (m.typeAssumed) notes.push({ text: '⚠ type assumed', kind: 'warn' });
  return notes;
}

function TermCard({ term, index, summary }: { term: Term; index: number; summary: GpaSummary }) {
  const s = summary.terms[index];
  return (
    <details className="term">
      <summary>
        <span className="term-title">
          {term.label} <span className="pill">{term.slot ?? 'Special term'}</span>
        </span>
        <span className="term-figs">
          GPA <b>{fmt(s?.gpa)}</b> · CGPA <b>{fmt(s?.cgpa)}</b> · {s?.gradedAU ?? 0} graded AU
        </span>
      </summary>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Code</th>
              <th>Title</th>
              <th className="num">AU</th>
              <th>Type</th>
              <th>Grade</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {term.modules.length === 0 && (
              <tr>
                <td colSpan={6} className="hint">No modules in this term.</td>
              </tr>
            )}
            {term.modules.map((m) => (
              <tr key={m.id} className={m.status === 'planned' ? 'planned' : ''}>
                <td className="code">{m.code || '—'}</td>
                <td>{m.title}</td>
                <td className="num">{m.au}</td>
                <td>{m.type}</td>
                <td>{m.status === 'planned' ? `${m.expectedGrade ?? '—'} (planned)` : (m.grade ?? '—')}</td>
                <td>
                  {moduleNotes(m, summary).map((n, i) => (
                    <span key={i} className={n.kind === 'warn' ? 'tag-warn' : 'pill'} style={{ marginRight: 4 }}>
                      {n.text}
                    </span>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function OptimizerModal({ onClose }: { onClose(): void }) {
  const { plan, settings, refresh } = useAppData();
  const [error, setError] = useState<string | null>(null);
  const result: FgoOptimization | null = useMemo(
    () => (plan ? services.gpa.optimize(plan.plan, settings.effective) : null),
    [plan, settings],
  );
  if (!plan || !result) return null;

  async function apply() {
    if (!plan || !result) return;
    const n = result.suggestions.length;
    if (!window.confirm(`Convert ${n} module${n === 1 ? '' : 's'} to 'S'? This changes their grade in your data; you can change any back later. The old version is kept as a backup.`)) return;
    try {
      await services.gpa.applyOptimization(plan, result);
      await refresh();
      onClose();
    } catch (e) {
      setError(msg(e));
      await refresh();
    }
  }

  return (
    <Modal
      title="🚀 FGO optimizer"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Close</button>
          {result.suggestions.length > 0 && (
            <button className="btn btn-primary" onClick={() => void apply()}>
              Apply these {result.suggestions.length} change{result.suggestions.length === 1 ? '' : 's'}
            </button>
          )}
        </>
      }
    >
      {result.currentCGPA === null ? (
        <p className="hint">Add some letter-graded modules first; there is nothing to optimize yet.</p>
      ) : result.suggestions.length === 0 ? (
        <div className="alert alert-info">Your current grades are already optimal: no FGO conversion within the AU caps would raise your CGPA any further.</div>
      ) : (
        <>
          <div className="cgpa-compare">
            <div>
              <div className="stat-label">Current CGPA</div>
              <div className="stat-value">{fmt(result.currentCGPA)}</div>
            </div>
            <div className="arrow">→</div>
            <div>
              <div className="stat-label">Optimized CGPA</div>
              <div className="stat-value text-ok">{fmt(result.optimizedCGPA)}</div>
            </div>
          </div>
          {result.allowances.map(
            (a) =>
              a.suggestions.length > 0 && (
                <div key={a.allowance.id} style={{ marginBottom: 14 }}>
                  <h3 style={{ fontSize: 14, marginBottom: 6 }}>
                    {a.allowance.label}: using {a.usedAU} of {a.allowance.capAU - a.alreadyUsedAU} AU still free
                  </h3>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr><th>Code</th><th>Title</th><th className="num">AU</th><th>Term</th><th>Change</th></tr>
                      </thead>
                      <tbody>
                        {a.suggestions.map((c) => (
                          <tr key={c.moduleId}>
                            <td className="code">{c.code}</td>
                            <td>{c.title}</td>
                            <td className="num">{c.au}</td>
                            <td>{c.termLabel}</td>
                            <td>{c.grade} → <b>S</b></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ),
          )}
          <p className="hint">
            This finds the mathematically best combination within the FGO caps, given what you have entered. It cannot know your programme's
            FGO-ineligible module list, so check eligibility before applying for FGO on your official record.
          </p>
        </>
      )}
      {error && <div className="alert alert-bad" style={{ marginTop: 10 }}>{error}</div>}
    </Modal>
  );
}

export function TrackerPage({ goImport, goPlanner }: { goImport(): void; goPlanner(): void }) {
  const { ready, plan, settings, error, refresh } = useAppData();
  const [optimizing, setOptimizing] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const summary = useMemo(() => (plan ? services.gpa.summarize(plan.plan, settings.effective) : null), [plan, settings]);

  if (!ready) return <p className="hint">Loading…</p>;
  if (error) return <div className="alert alert-bad">{error}</div>;
  if (!plan || !summary) {
    return (
      <section className="card">
        <h2>No plan yet</h2>
        <p className="hint">Import your transcript, a gpa mapper export or a Sem Mapper backup, or build a plan in the Planner, to see your CGPA, FGO usage and progress.</p>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn btn-primary" onClick={goImport}>Go to Import</button>
          <button className="btn" onClick={goPlanner}>Go to Planner</button>
        </div>
      </section>
    );
  }

  const converted = services.gpa.optimizerChanges(plan.plan);

  async function resetOptimizer() {
    if (!plan || converted === 0) return;
    if (!window.confirm(`Put ${converted} module${converted === 1 ? '' : 's'} back to the grade ${converted === 1 ? 'it' : 'they'} had before the optimizer changed ${converted === 1 ? 'it' : 'them'} to S? A module whose grade you have changed since is left as it is.`)) return;
    setResetError(null);
    try {
      await services.gpa.resetOptimization(plan);
    } catch (e) {
      setResetError(msg(e));
    }
    await refresh();
  }

  return (
    <>
      <StatCards summary={summary} />
      <div className="card banner">
        <div>
          <strong>🚀 FGO optimizer</strong>
          <p className="hint">Find the best combination of S/U conversions to maximize your CGPA within the FGO caps.{converted > 0 ? ` ${converted} module${converted === 1 ? ' is' : 's are'} currently turned into S by the optimizer.` : ''}</p>
          {resetError && <div className="alert alert-bad small" role="alert">{resetError}</div>}
        </div>
        <div className="row">
          <button className="btn btn-primary" onClick={() => setOptimizing(true)}>Optimize</button>
          <button className="btn" disabled={converted === 0} title={converted === 0 ? 'The optimizer has not changed any grade' : 'Put the grades the optimizer changed back'} onClick={() => void resetOptimizer()}>Reset optimizer</button>
        </div>
      </div>
      <div className="grid-2">
        <Estimator plan={plan.plan} key={plan.plan.id} />
        <div className="card">
          <h2>📈 GPA / CGPA progression</h2>
          {summary.series.length === 0 ? (
            <p className="hint">Add graded modules to see your progression.</p>
          ) : (
            <LineChart
              points={summary.series.map((p, i) => ({ label: plan.plan.terms[i]?.slot ?? 'ST', gpa: p.gpa, cgpa: p.cgpa }))}
            />
          )}
        </div>
      </div>
      <section className="card">
        <h2>Terms</h2>
        <p className="hint">
          {plan.plan.terms.length} term{plan.plan.terms.length === 1 ? '' : 's'}. Open a term to see its modules and how retakes were counted.
          Add, edit and move modules in the <button className="link-btn" onClick={goPlanner}>Planner</button>.
        </p>
        <div className="terms">
          {plan.plan.terms.map((t, i) => (
            <TermCard key={t.id} term={t} index={i} summary={summary} />
          ))}
        </div>
      </section>
      {optimizing && <OptimizerModal onClose={() => setOptimizing(false)} />}
    </>
  );
}
