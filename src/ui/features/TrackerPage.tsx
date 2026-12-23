import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { FgoOptimization } from '../../domain/gpa';
import type { Plan, PlanModule, Term } from '../../domain/model';
import type { GpaSummary } from '../../app/services/GpaService';
import { useAppData } from '../AppData';
import { LineChart } from '../components/LineChart';
import { Modal } from '../components/Modal';
import { Icon } from '../components/Icon';
import { storageMode } from '../bootstrap';
import { errorMessage, fmtGpa } from '../format';

import { services } from '../services';

const fmt = fmtGpa;
const parseNum = (s: string): number | null => {
  const n = parseFloat(s);
  return Number.isNaN(n) ? null : n;
};
const msg = errorMessage;

function FgoBar({ label, usedAU, capAU, overCap }: { label: string; usedAU: number; capAU: number; overCap: boolean }) {
  return (
    <li>
      <div className="fgo-line">
        <span>{label}</span>
        <span className={overCap ? 'text-bad' : ''}>
          {usedAU} / {capAU} AU{overCap ? ' · over the limit' : ''}
        </span>
      </div>
      <div className="progress">
        <div className={`progress-fill ${overCap ? 'bad' : ''}`} style={{ width: `${capAU > 0 ? Math.min(100, (usedAU / capAU) * 100) : usedAU > 0 ? 100 : 0}%` }} />
      </div>
    </li>
  );
}

/** Modules passed in two semesters are counted twice, which makes every CGPA figure wrong if one is a duplicate. */
function RepeatedNotice({ summary }: { summary: GpaSummary }) {
  if (!summary.repeated) return null;
  const { modules, cgpaOnce } = summary.repeated;
  return (
    <div className="alert alert-warn small" role="alert">
      <strong>Counted twice:</strong>{' '}
      {modules.map((r) => `${r.code} (${[...r.extras, r.last].map((a) => a.termLabel).join(' and ')})`).join('; ')}. NTU does not let you repeat a module you have passed, so this is
      probably a duplicate. Counted once, your CGPA would be <strong>{fmt(cgpaOnce)}</strong>, not {fmt(summary.cgpa)}. Remove the extra one in the Planner.
    </div>
  );
}

/** The page's one headline: the CGPA, with the S/U allowance and the optimizer beside it. */
function GpaHead({ summary, actions }: { summary: GpaSummary; actions: ReactNode }) {
  return (
    <section className="gpa-head" data-tour="gpa">
      <div className="gpa-cgpa">
        <h2 className="page-title">Your grades</h2>
        <p className="gpa-figure">
          <span className="gpa-number">{fmt(summary.cgpa)}</span>
          <span className="hint">CGPA from {summary.overall.au} graded AU</span>
        </p>
      </div>
      <div className="gpa-fgo">
        <h3>FGO (S/U) allowance</h3>
        <ul className="plain fgo-list">
          {summary.fgoTotal && <FgoBar label="Total, all modules" {...summary.fgoTotal} />}
          {summary.fgo.map((u) => (
            <FgoBar key={u.allowance.id} label={u.allowance.label} usedAU={u.usedAU} capAU={u.allowance.capAU} overCap={u.overCap} />
          ))}
        </ul>
        {actions}
      </div>
    </section>
  );
}

function Estimator({ plan }: { plan: Plan }) {
  const { plan: loaded, refresh } = useAppData();
  const [target, setTarget] = useState(plan.gpa.targetCGPA === null ? '' : String(plan.gpa.targetCGPA));
  const [remaining, setRemaining] = useState(plan.gpa.remainingAU === null ? '' : String(plan.gpa.remainingAU));
  const [saveError, setSaveError] = useState<string | null>(null);
  const latest = useRef(loaded);
  latest.current = loaded;
  const synced = useRef({ target: plan.gpa.targetCGPA, remaining: plan.gpa.remainingAU });
  const pendingValues = useRef<{ t: number | null; r: number | null } | null>(null);

  // Sync local inputs when plan.gpa changes externally (e.g. scenario adopt or backup restore).
  useEffect(() => {
    const extT = plan.gpa.targetCGPA;
    const extR = plan.gpa.remainingAU;
    if (extT !== synced.current.target || extR !== synced.current.remaining) {
      synced.current = { target: extT, remaining: extR };
      setTarget(extT === null ? '' : String(extT));
      setRemaining(extR === null ? '' : String(extR));
      pendingValues.current = null;
    }
  }, [plan.gpa.targetCGPA, plan.gpa.remainingAU]);

  const t = parseNum(target);
  const r = parseNum(remaining);
  const { required, outcome } = services.gpa.estimate(plan, t, r);

  const flush = (nextT: number | null, nextR: number | null) => {
    const now = latest.current;
    if (!now || (now.plan.gpa.targetCGPA === nextT && now.plan.gpa.remainingAU === nextR)) {
      pendingValues.current = null;
      return;
    }
    pendingValues.current = null;
    services.gpa
      .setEstimator(now, nextT, nextR)
      .then(() => {
        synced.current = { target: nextT, remaining: nextR };
        return refresh();
      })
      .then(() => setSaveError(null))
      .catch((e: unknown) => {
        setSaveError(msg(e));
        void refresh();
      });
  };

  // Save a moment after typing stops, so the two fields never lose focus.
  useEffect(() => {
    const cur = latest.current;
    if (!cur || (cur.plan.gpa.targetCGPA === t && cur.plan.gpa.remainingAU === r)) {
      pendingValues.current = null;
      return;
    }
    pendingValues.current = { t, r };
    const timer = setTimeout(() => flush(t, r), 600);
    return () => {
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, r]);

  // Flush any unsaved edit if the user switches tabs before the debounce timer fires.
  useEffect(() => {
    return () => {
      if (pendingValues.current) flush(pendingValues.current.t, pendingValues.current.r);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="card">
      <h2>Target CGPA</h2>
      <div className="form-row">
        <label>
          Target CGPA
          <input type="number" min={0} max={5} step={0.01} value={target} onChange={(e) => setTarget(e.target.value)} onBlur={() => flush(t, r)} />
        </label>
        <label>
          Remaining graded AUs
          <input type="number" min={0} step={0.5} value={remaining} onChange={(e) => setRemaining(e.target.value)} onBlur={() => flush(t, r)} />
        </label>
      </div>
      {outcome.kind === 'incomplete' && <p className="hint">Enter your target CGPA and remaining graded AUs to see the pace you need.</p>}
      {outcome.kind === 'impossible' && (
        <div className="alert alert-bad">
          Not reachable: you would need to average <strong>{required?.toFixed(2)}</strong>, which exceeds the maximum grade point of 5.00.
        </div>
      )}
      {outcome.kind === 'secured' && (
        <div className="alert alert-ok">You have already secured this target: any passing average from here keeps you there.</div>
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
  if (m.typeAssumed) notes.push({ text: 'type assumed', kind: 'warn' });
  return notes;
}

function TermCard({ term, index, summary }: { term: Term; index: number; summary: GpaSummary }) {
  const s = summary.terms[index];
  return (
    <details className="term">
      <summary>
        <span className="term-title">
          {term.label}{term.kind === 'special' && <span className="pill">Special term</span>}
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

function OptimizerModal({ summary, onClose }: { summary: GpaSummary; onClose(): void }) {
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
    if (!window.confirm(`Use FGO on ${n} module${n === 1 ? '' : 's'}? A to D becomes S; an F becomes U and earns no AU. This changes their grade in your data; you can change any back later. The old version is kept as a backup.`)) return;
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
      title="FGO optimizer"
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
      <RepeatedNotice summary={summary} />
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
            <div className="arrow"><Icon name="arrowRight" size={22} /></div>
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
                    {a.allowance.label}: using {a.usedAU} of {a.freeAU} AU still free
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
                            <td>{c.grade} → <b>{c.becomes}</b>{c.becomes === 'U' ? ' (earns no AU)' : ''}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ),
          )}
          <p className="hint">
            This is the best combination within the FGO limits, leaving out the final year project and the internship. It does not check the
            minimum letter-graded AU you need to graduate, or modules with an academic sanction. NTU shows S as P (Pass) and U as NR (No Record), and a
            declaration there cannot be undone.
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
  const [resetNote, setResetNote] = useState<string | null>(null);

  const summary = useMemo(() => (plan ? services.gpa.summarize(plan.plan, settings.effective) : null), [plan, settings]);

  if (!ready) return <p className="hint">Loading…</p>;
  if (error) return <div className="alert alert-bad">{error}</div>;
  if (!plan || !summary) {
    return (
      <section className="card">
        <h2>No plan yet</h2>
        <p className="hint">Import your transcript, a gpa mapper export or a Sem Mapper backup, or build a plan in the Planner, to see your CGPA, FGO usage and progress.</p>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn btn-primary" onClick={goImport}>Import grades</button>
          <button className="btn" onClick={goPlanner}>Go to Planner</button>
        </div>
      </section>
    );
  }

  const converted = services.gpa.optimizerChanges(plan.plan);

  async function resetOptimizer() {
    if (!plan) return;
    setResetError(null);
    setResetNote(null);
    if (converted === 0) {
      const where = storageMode === 'browser' ? "in your browser's backups" : 'in the data/backups folder';
      setResetNote(`There is nothing to reset: the optimizer has not changed any grade since it started remembering the old ones. Grades it changed before that cannot be put back automatically; change those modules in the Planner (older versions of your plan are kept ${where}).`);
      return;
    }
    if (!window.confirm(`Put ${converted} module${converted === 1 ? '' : 's'} back to the grade ${converted === 1 ? 'it' : 'they'} had before the optimizer changed ${converted === 1 ? 'it' : 'them'}? A module whose grade you have changed since is left as it is.`)) return;
    try {
      await services.gpa.resetOptimization(plan);
    } catch (e) {
      setResetError(msg(e));
    }
    await refresh();
  }

  return (
    <>
      <GpaHead
        summary={summary}
        actions={
          <div className="fgo-actions">
            <div className="row">
              <button className="btn btn-primary" onClick={() => setOptimizing(true)}>Find the best S/U choices</button>
              <button className="btn btn-quiet" title="Put the grades the optimizer changed back" onClick={() => void resetOptimizer()}>Reset optimizer{converted > 0 ? ` (${converted})` : ''}</button>
            </div>
            <p className="hint">Picks which modules to use FGO on to raise your CGPA most within the limits.{converted > 0 ? ` ${converted} module${converted === 1 ? ' is' : 's are'} currently changed by it.` : ''}</p>
            {resetError && <div className="alert alert-bad small" role="alert">{resetError}</div>}
            {resetNote && <div className="alert alert-info small" role="status">{resetNote}</div>}
          </div>
        }
      />
      <RepeatedNotice summary={summary} />
      <div className="grid-2">
        <Estimator plan={plan.plan} key={plan.plan.id} />
        <div className="card">
          <h2>GPA by semester</h2>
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
        <h2>Semesters</h2>
        <p className="hint">
          Open a semester to see its modules and how retakes were counted. To change modules, use the <button className="link-btn" onClick={goPlanner}>Planner</button>.
        </p>
        <div className="terms">
          {plan.plan.terms.map((t, i) => (
            <TermCard key={t.id} term={t} index={i} summary={summary} />
          ))}
        </div>
      </section>
      {optimizing && <OptimizerModal summary={summary} onClose={() => setOptimizing(false)} />}
    </>
  );
}
