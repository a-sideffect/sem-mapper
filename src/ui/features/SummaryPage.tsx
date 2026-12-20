import { useEffect, useState } from 'react';
import type { AuditReport } from '../../app/services/AuditService';
import type { GraduationReport, HonoursReport } from '../../app/services/GraduationService';
import { orderTerms } from '../../domain/plan/termOrder';
import { termAU } from '../../domain/plan/load';
import type { BucketProgress } from '../../domain/audit';
import { fmtAU, fmtGpa } from '../format';
import { useAppData } from '../AppData';
import { programme, services } from '../services';

const au = fmtAU;
const fmt = fmtGpa;
const ICON = { fail: '✗', warn: '!', pass: '✓' } as const;

function Buckets({ rows, depth = 0 }: { rows: BucketProgress[]; depth?: number }) {
  return (
    <>
      {rows.map((b) => (
        <FragmentRow key={b.id} b={b} depth={depth} />
      ))}
    </>
  );
}
function FragmentRow({ b, depth }: { b: BucketProgress; depth: number }) {
  return (
    <>
      <tr>
        <td style={{ paddingLeft: 10 + depth * 16 }}>{b.label}</td>
        <td className="num">{au(b.required)}</td>
        <td className="num">{au(b.earned)}</td>
        <td className="num">{au(b.planned)}</td>
        <td className="num">{b.shortfall > 0 ? <b>{au(b.shortfall)} short</b> : 'met'}</td>
      </tr>
      {b.children && <Buckets rows={b.children} depth={depth + 1} />}
    </>
  );
}

/** A plain, print-friendly summary of the plan and its audit. Use "Print" and choose "Save as PDF" to keep a copy. */
export function SummaryPage({ goPlanner }: { goPlanner(): void }) {
  const { ready, plan, settings } = useAppData();
  const [audit, setAudit] = useState<AuditReport | null>(null);
  const [check, setCheck] = useState<GraduationReport | null>(null);
  const [honours, setHonours] = useState<HonoursReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!plan) {
      setAudit(null);
      setCheck(null);
      setHonours(null);
      setError(null);
      return;
    }
    let alive = true;
    (async () => {
      try {
        const [a, c] = await Promise.all([services.audit.audit(plan.plan, settings.effective), services.graduation.run(plan.plan, settings.effective)]);
        if (!alive) return;
        setAudit(a);
        setCheck(c);
        setHonours(services.graduation.honours(plan.plan, settings.effective));
        setError(null);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [plan, settings]);

  if (!ready) return <p className="hint">Loading…</p>;
  if (!plan) {
    return (
      <section className="card">
        <h2>Summary</h2>
        <p className="hint">Build a plan first. This page then gives a printable summary of it.</p>
        <div className="row" style={{ marginTop: 10 }}><button className="btn btn-primary" onClick={goPlanner}>Go to the Planner</button></div>
      </section>
    );
  }
  if (error) return <div className="alert alert-bad">{error}</div>;
  if (!audit || !check || !honours) return <p className="hint">Preparing the summary…</p>;

  const terms = orderTerms(plan.plan.terms);
  const a = audit.audit;
  const p = honours.projection;
  const problems = check.groups.flatMap((g) => g.results.filter((r) => r.severity !== 'pass').map((r) => ({ group: g.group, r })));
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  return (
    <div className="print-sheet">
      <div className="row no-print" style={{ justifyContent: 'space-between' }}>
        <p className="hint">A plain copy of your plan and its audit. Press Print, then choose "Save as PDF" as the printer to keep a file.</p>
        <button className="btn btn-primary" onClick={() => window.print()}>Print or save as PDF</button>
      </div>

      <section className="card">
        <h1 className="sheet-title">{plan.plan.name}</h1>
        <p className="hint">{programmeName()} · summary as of {today}</p>
        <div className={`alert ${check.ready ? 'alert-ok' : 'alert-bad'}`} style={{ marginTop: 10 }}>
          {check.ready ? '✓ The plan meets every requirement.' : `✗ ${check.counts.fail} requirement${check.counts.fail === 1 ? '' : 's'} not met.`} {check.counts.warn} warning{check.counts.warn === 1 ? '' : 's'}.
          {' '}{au(a.totalPlanned)} AU planned ({au(a.totalEarned)} earned) against a minimum of {a.totalRequired}.
        </div>
        {problems.length > 0 && (
          <ul className="plain" style={{ marginTop: 10 }}>
            {problems.map(({ group, r }, i) => (
              <li key={i}><b>[{ICON[r.severity]}] {group}:</b> {r.message}{r.fixHint ? <span className="hint"> Fix: {r.fixHint}</span> : null}</li>
            ))}
          </ul>
        )}
      </section>

      <section className="card card-flow">
        <h2>Semester by semester</h2>
        {terms.map((t) => {
          const total = termAU(t);
          const hosts = plan.plan.exchangeMappings.filter((x) => x.termId === t.id);
          return (
            <div className="summary-term" key={t.id}>
              <h3>{t.label}{t.slot ? ` (${t.slot})` : ' (special term)'}{t.mode !== 'normal' ? ` · ${t.mode} semester` : ''} <span className="hint">{au(total.total)} AU{t.overloadApproved ? ` · overload approved${t.overloadCap ? ` to ${t.overloadCap}` : ''}` : ''}</span></h3>
              <table>
                <tbody>
                  {t.modules.map((m) => (
                    <tr key={m.id}>
                      <td className="code">{m.code || '—'}</td>
                      <td>{m.title}</td>
                      <td className="num">{m.au}</td>
                      <td>{m.type}</td>
                      <td>{m.status === 'completed' ? `Grade ${m.grade ?? '—'}` : m.expectedGrade ? `Planned, expect ${m.expectedGrade}` : 'Planned'}</td>
                    </tr>
                  ))}
                  {hosts.map((x) => (
                    <tr key={x.id}>
                      <td className="code">{x.hostCode}</td>
                      <td>{x.hostTitle} (exchange)</td>
                      <td className="num">{x.hostAU}</td>
                      <td>{x.target.kind === 'equivalent' ? `= ${x.target.code}` : x.target.bucket}</td>
                      <td>{x.status}{x.grade ? `, ${x.grade}` : ''}</td>
                    </tr>
                  ))}
                  {t.modules.length === 0 && hosts.length === 0 && <tr><td className="hint" colSpan={5}>Nothing planned.</td></tr>}
                </tbody>
              </table>
            </div>
          );
        })}
      </section>

      <section className="card">
        <h2>Degree requirements</h2>
        <p className="hint">Each bucket is a minimum; more than the minimum is fine.</p>
        <table>
          <thead><tr><th>Bucket</th><th className="num">Minimum</th><th className="num">Earned</th><th className="num">With plan</th><th className="num"></th></tr></thead>
          <tbody><Buckets rows={a.buckets} /></tbody>
        </table>
        <h3 style={{ marginTop: 12 }}>Specialisations</h3>
        <p>
          {a.activePlan.awarded.length > 0
            ? `${a.activePlan.awarded.map((id) => a.specs.find((s) => s.id === id)?.name).join(' + ')} ${a.showingSuggestion ? '(suggested; none chosen yet)' : '(your choice)'}`
            : a.chosen.length > 0 ? `Aiming for ${a.chosen.map((id) => a.specs.find((s) => s.id === id)?.name).join(' + ')}, not yet reachable with this plan.` : 'None can be awarded from this plan yet.'}
        </p>
      </section>

      <section className="card">
        <h2>CGPA and honours</h2>
        <table>
          <thead><tr><th>Scenario</th><th className="num">CGPA</th><th>Class</th><th>{honours.rules.distinctionName}</th></tr></thead>
          <tbody>
            {[p.current, p.projected, p.best, p.worst].map((s) => (
              <tr key={s.label}><td>{s.label}</td><td className="num">{fmt(s.cgpa)}</td><td>{s.classification.band?.label ?? '—'}</td><td>{s.classification.highestDistinction === 'yes' ? 'Yes' : s.classification.highestDistinction === 'no' ? 'No' : 'Not decided'}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="hint" style={{ marginTop: 6 }}>Best case: an A for all planned graded modules without an expected grade. Worst case: an F, with free FGO taking over what it can. Classes use the CGPA to 2 decimals.</p>
      </section>
    </div>
  );
}

function programmeName(): string {
  return `${programme.name} ${programme.cohort}`;
}
