import { useMemo, useState } from 'react';
import type { GraduationReport, HonoursReport } from '../../app/services/GraduationService';
import type { Scenario } from '../../domain/honours';
import { useAppData } from '../AppData';
import { services } from '../services';

const ICON = { fail: '❌', warn: '⚠️', pass: '✅' } as const;
const fmt = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toFixed(2));

function hdText(s: Scenario): string {
  const hd = s.classification.highestDistinction;
  if (hd === 'yes') return 'Yes';
  if (hd === 'no') return 'No';
  return s.cgpa === null ? '—' : 'Not decided';
}

function ScenarioRow({ s, needsFyp }: { s: Scenario; needsFyp: boolean }) {
  return (
    <tr>
      <td>{s.label}</td>
      <td className="num"><b>{fmt(s.cgpa)}</b></td>
      <td>{s.classification.band?.label ?? '—'}</td>
      <td>{needsFyp ? hdText(s) : '—'}</td>
      <td className="num">{fmt(s.fypAverage)}</td>
    </tr>
  );
}

function Honours({ h, bandsSet }: { h: HonoursReport; bandsSet: boolean }) {
  const p = h.projection;
  const hdMin = h.rules.highestDistinction;
  const rows = h.whatItTakes.rows;
  const remaining = h.whatItTakes.remainingAU;
  return (
    <>
      <section className="card">
        <h2>Projected CGPA</h2>
        <p className="hint">
          {fmt(p.current.cgpa)} now from completed modules. {p.plannedGradedAU} AU of planned, letter-graded modules are still to come: {p.plannedWithExpectedAU} AU have an expected grade,
          and the best and worst cases cover the other {p.plannedWithoutExpectedAU} AU (an A for all of them, or an F for all of them with the free FGO allowance taking over as many failed modules as it can{p.worst.fgoAbsorbedAU ? `: ${p.worst.fgoAbsorbedAU} AU in this plan` : ''}). Pass/fail and exchange modules never count. Classes use the CGPA rounded to 2 decimals.
        </p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Scenario</th><th className="num">CGPA</th><th>Class</th><th>{h.rules.distinctionName}</th><th className="num">{h.rules.fypCode ?? 'Project'} average</th></tr></thead>
            <tbody>
              {[p.current, p.projected, p.best, p.worst].map((s) => <ScenarioRow key={s.label} s={s} needsFyp />)}
            </tbody>
          </table>
        </div>
        {!bandsSet && <div className="alert alert-warn small" style={{ marginTop: 10 }}>No honours bands are set. Enter them in Settings to see a class.</div>}
        <p className="hint" style={{ marginTop: 8 }}>
          {hdMin
            ? <>{h.rules.distinctionName} needs a CGPA of {hdMin.minCGPA} or more and a grade of {hdMin.minFypGrade} or better in {h.rules.fypCode ?? 'its module'}. That grade is the AU-weighted average of its {h.rules.fypParts === 2 ? 'two parts' : 'parts'}
              {' '}(now: {fmt(h.fypNow.average)}; with expected grades: {fmt(h.fypExpected.average)}).</>
            : 'This programme has no distinction rule.'}
        </p>
      </section>

      <section className="card">
        <h2>What it takes</h2>
        <p className="hint">
          The average grade point you need on the {remaining} AU still to be graded, to reach each class (or keep it, when you are already there). Same arithmetic as the target
          CGPA estimator in the GPA tab.
        </p>
        {rows.length === 0 ? (
          <p className="hint">No bands set.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Class</th><th className="num">Minimum CGPA</th><th></th><th className="num">Average needed</th><th>About</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.band.label}>
                    <td><b>{r.band.label}</b></td>
                    <td className="num">{fmt(r.band.minCGPA)}</td>
                    <td>{r.mode === 'keep' ? 'keep' : 'reach'}</td>
                    <td className="num">
                      {r.outcome === 'secured' ? <span className="text-ok">Secured</span> : r.outcome === 'impossible' ? <span className="text-bad">Not reachable</span> : <b>{fmt(r.required)}</b>}
                    </td>
                    <td>{r.outcome === 'needed' && r.grade ? `about ${r.grade}` : r.outcome === 'secured' ? 'any passing grade' : r.required !== null ? `above 5.00` : remaining === 0 ? 'nothing left to grade' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

/** One button runs every rule; below it, the honours figures. */
export function GraduationPage({ goPlanner }: { goPlanner(): void }) {
  const { ready, plan, settings } = useAppData();
  const [report, setReport] = useState<GraduationReport | null>(null);
  const [ranRevision, setRanRevision] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const honours = useMemo(() => (plan ? services.graduation.honours(plan.plan, settings.effective) : null), [plan, settings]);

  if (!ready) return <p className="hint">Loading…</p>;
  if (!plan) {
    return (
      <section className="card">
        <h2>Graduation Check</h2>
        <p className="hint">Build a plan first, then one button checks it against every rule.</p>
        <div className="row" style={{ marginTop: 10 }}><button className="btn btn-primary" onClick={goPlanner}>Go to the Planner</button></div>
      </section>
    );
  }

  async function run() {
    if (!plan) return;
    setRunning(true);
    setError(null);
    try {
      setReport(await services.graduation.run(plan.plan, settings.effective));
      setRanRevision(plan.revision);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  const stale = report !== null && ranRevision !== plan.revision;

  return (
    <>
      <section className="card">
        <h2>Graduation Check</h2>
        <p className="hint">Runs every rule in the app over your plan (workload, offerings, prerequisites, degree requirements, internship, CSL, FYP, exchange and honours) and tells you what passes, what to look at, and what stops you graduating.</p>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn btn-primary" disabled={running} onClick={() => void run()}>{running ? 'Checking…' : report ? 'Run the check again' : 'Run graduation check'}</button>
          {report && !stale && <span className="hint">Checked {report.rulesRun} rules.</span>}
          {stale && <span className="text-warn">Your plan has changed since this check. Run it again.</span>}
        </div>
        {error && <div className="alert alert-bad" style={{ marginTop: 10 }}>{error}</div>}
        {report && (
          <div className={`alert ${report.ready ? 'alert-ok' : 'alert-bad'}`} style={{ marginTop: 12 }} role="status">
            {report.ready ? (
              <><b>✓ Your plan meets every requirement.</b> {report.counts.warn > 0 ? `${report.counts.warn} warning${report.counts.warn === 1 ? '' : 's'} to look at; warnings are advice and do not stop you graduating.` : 'Nothing to look at.'}</>
            ) : (
              <><b>✗ Not ready: {report.counts.fail} requirement{report.counts.fail === 1 ? '' : 's'} not met.</b> {report.counts.warn} warning{report.counts.warn === 1 ? '' : 's'}, {report.counts.pass} rule result{report.counts.pass === 1 ? '' : 's'} passed.</>
            )}
          </div>
        )}
      </section>

      {report && report.groups.map((g) => {
        const bad = g.results.some((r) => r.severity === 'fail');
        const warn = g.results.some((r) => r.severity === 'warn');
        return (
          <section className="card" key={g.group}>
            <h2>{bad ? ICON.fail : warn ? ICON.warn : ICON.pass} {g.group}</h2>
            <ul className="plain check-list">
              {g.results.map((r, i) => (
                <li key={i} className={r.severity === 'fail' ? 'text-bad' : r.severity === 'warn' ? 'text-warn' : ''}>
                  <span aria-hidden="true">{ICON[r.severity]}</span> <span className="sr-only">{r.severity}: </span>{r.message}
                  {r.fixHint && r.severity !== 'pass' && <div className="hint">Fix: {r.fixHint}</div>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {honours && <Honours h={honours} bandsSet={honours.rules.bands.length > 0} />}
    </>
  );
}
