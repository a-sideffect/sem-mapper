import { useEffect, useMemo, useState } from 'react';
import type { AuditReport } from '../../app/services/AuditService';
import type { BucketProgress, SpecAudit } from '../../domain/audit';
import { useAppData } from '../AppData';
import { programme, services } from '../services';
import { useEditor } from './planner/useEditor';

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function BucketRow({ b, depth = 0 }: { b: BucketProgress; depth?: number }) {
  const earnedPct = Math.min(100, (b.earned / b.required) * 100);
  const plannedPct = Math.min(100, (b.planned / b.required) * 100);
  const met = b.shortfall === 0;
  const over = b.planned > b.required;
  return (
    <>
      <div className={`bucket-row ${depth ? 'bucket-child' : ''}`}>
        <div className="bucket-head">
          <b>{b.label}</b>
          <span className={met ? 'text-ok' : 'text-bad'}>
            {met ? '✓ ' : ''}
            {fmt(b.planned)} / {fmt(b.required)} AU{over ? ' (above the minimum, which is fine)' : ''}
            {!met && ` · ${fmt(b.shortfall)} AU short`}
          </span>
        </div>
        <div className="stack" role="img" aria-label={`${b.label}: ${fmt(b.earned)} AU earned, ${fmt(b.planned)} AU planned, minimum ${fmt(b.required)}`}>
          <div className={`stack-planned ${met ? '' : 'short'}`} style={{ width: `${plannedPct}%` }} />
          <div className="stack-earned" style={{ width: `${earnedPct}%` }} />
        </div>
        <div className="hint">{fmt(b.earned)} AU earned · {fmt(b.planned)} AU with your plan</div>
      </div>
      {b.children?.map((c) => <BucketRow key={c.id} b={c} depth={depth + 1} />)}
    </>
  );
}

function SpecCard({ s, min }: { s: SpecAudit; min: { minCourses: number; minAU: number } }) {
  const status = s.awardedNow
    ? { text: 'Can be awarded now', cls: 'pill-done' }
    : s.achievable
      ? { text: 'Will be awarded when your plan is done', cls: 'pill-done' }
      : s.leftOut
        ? { text: 'Meets the minimums but left out', cls: 'pill-warn' }
        : { text: 'Not yet', cls: '' };
  const c = s.standing;
  return (
    <div className="spec-card">
      <div className="bucket-head">
        <b>{s.name}</b>
        <span className={`pill ${status.cls}`}>{status.text}</span>
      </div>
      <div className="hint">
        {c.count} of {min.minCourses} courses · {fmt(c.au)} of {fmt(min.minAU)} AU ({s.standingEarned.count} courses earned)
        {(c.needCourses > 0 || c.needAU > 0) && <> · needs {c.needCourses > 0 ? `${c.needCourses} more course${c.needCourses === 1 ? '' : 's'}` : ''}{c.needCourses > 0 && c.needAU > 0 ? ' and ' : ''}{c.needAU > 0 ? `${fmt(c.needAU)} more AU` : ''}</>}
      </div>
      {s.counted.length > 0 && (
        <div className="spec-courses">
          {s.counted.map((x) => (
            <span key={x.moduleId} className={`pill ${x.state === 'earned' ? 'pill-done' : ''}`} title={x.title}>{x.code}{x.state === 'planned' ? ' (planned)' : ''}</span>
          ))}
        </div>
      )}
    </div>
  );
}

/** The degree audit: progress against every minimum, the MPE rule, how modules are counted, and specialisations. */
export function AuditPage({ goPlanner }: { goPlanner(): void }) {
  const { ready, plan, settings } = useAppData();
  const editor = useEditor();
  const [report, setReport] = useState<AuditReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!plan) {
      setReport(null);
      return;
    }
    let alive = true;
    services.audit.audit(plan.plan, settings.effective).then((r) => alive && setReport(r)).catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [plan, settings]);

  const choices = useMemo(() => services.audit.bucketChoices(), []);
  const labelOf = (id: string | null) => (id === null ? 'Counts nowhere' : id === 'icc' ? 'ICC (part unknown)' : (choices.find((c) => c.id === id)?.label ?? id));

  if (!ready) return <p className="hint">Loading…</p>;
  if (!plan) {
    return (
      <section className="card">
        <h2>Degree audit</h2>
        <p className="hint">Build a plan first, then this page shows how it measures up against every requirement.</p>
        <div className="row" style={{ marginTop: 10 }}><button className="btn btn-primary" onClick={goPlanner}>Go to the Planner</button></div>
      </section>
    );
  }
  if (error) return <div className="alert alert-bad">{error}</div>;
  if (!report) return <p className="hint">Checking…</p>;

  const { audit } = report;
  const hard = audit.unmet.filter((u) => u.hard);
  const soft = audit.unmet.filter((u) => !u.hard);
  const spec = settings.effective.specialisation;
  const above = audit.totalPlanned > audit.totalRequired;

  return (
    <>
      <section className="card">
        <h2>Degree audit</h2>
        <p className="hint">
          {fmt(audit.totalPlanned)} AU counted with your plan ({fmt(audit.totalEarned)} earned) against a minimum of {audit.totalRequired}
          {above ? '. Being above the minimum is fine.' : '.'} Each bucket needs its own minimum: extra AU in one bucket never makes up for a shortfall in another, and
          ICC (Common Core, Professional Series, CSL) must be cleared in full.
        </p>
        {hard.length === 0 ? (
          <div className="alert alert-ok" style={{ marginTop: 10 }}>✓ Your plan meets every bucket minimum.</div>
        ) : (
          <div className="alert alert-bad" style={{ marginTop: 10 }}>
            <b>{hard.length} requirement{hard.length === 1 ? '' : 's'} not met by the plan:</b>
            <ul className="plain">{hard.map((u, i) => <li key={i}>{u.message} {u.hint && <span className="hint">{u.hint}</span>}</li>)}</ul>
          </div>
        )}
        {soft.length > 0 && (
          <details style={{ marginTop: 10 }}>
            <summary><b>{soft.length} suggestion{soft.length === 1 ? '' : 's'}</b> <span className="hint">(these do not stop graduation)</span></summary>
            <ul className="plain">{soft.map((u, i) => <li key={i}>{u.message} {u.hint && <span className="hint">{u.hint}</span>}</li>)}</ul>
          </details>
        )}
        {editor.error && <div className="alert alert-bad" style={{ marginTop: 10 }}>{editor.error}</div>}
      </section>

      <section className="card">
        <h2>Progress by bucket</h2>
        <p className="hint">The solid part is earned; the lighter part is what your plan adds.</p>
        <div className="buckets-list">{audit.buckets.map((b) => <BucketRow key={b.id} b={b} />)}</div>
      </section>

      <section className="card">
        <h2>MPE slots</h2>
        <p className="hint">Six MPEs: MPE-1 and MPE-2 can be SC3xxx or SC4xxx; MPE-3 to MPE-6 must be SC4xxx (so at least four are SC4xxx). Extra MPEs count as BDE once all six slots are filled.</p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Slot</th><th>Takes</th><th>Course</th><th>Status</th></tr></thead>
            <tbody>
              {audit.assignment.mpeSlots.map((s) => (
                <tr key={s.slotId}>
                  <td className="code">{s.slotId}</td>
                  <td>{s.allowedLevels.map((l) => `SC${l}xxx`).join(' or ')}</td>
                  <td>{s.occupant ? (s.occupant.placeholder ? <i>empty placeholder</i> : <><b>{s.occupant.code}</b> {s.occupant.title}</>) : <i>nothing yet</i>}</td>
                  <td>{s.occupant === null ? <span className="text-bad">Needs a course</span> : s.occupant.placeholder ? <span className="text-warn">To fill</span> : s.occupant.state === 'earned' ? <span className="text-ok">Earned</span> : 'Planned'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <h2>Specialisations</h2>
        <p className="hint">
          Each needs at least {spec.minCourses} courses and {spec.minAU} AU from its list, whether the courses count as MPE or BDE. A course counts toward at most one awarded
          specialisation, and you can earn up to {spec.maxAwarded}. The best choice is worked out for you: {audit.bestPlan.awarded.length === 0 ? 'none can be awarded yet.' : `${audit.bestPlan.awarded.map((id) => audit.specs.find((s) => s.id === id)?.name).join(' and ')}.`}
          {audit.bestPlan.alternatives.length > 1 && <> Other sets that would also work: {audit.bestPlan.alternatives.filter((s) => s.join() !== audit.bestPlan.awarded.join()).map((s) => s.map((id) => audit.specs.find((x) => x.id === id)?.name).join(' + ')).join('; ')}.</>}
        </p>
        <div className="spec-grid">{audit.specs.map((s) => <SpecCard key={s.id} s={s} min={spec} />)}</div>
      </section>

      <section className="card">
        <h2>How each module is counted</h2>
        <p className="hint">The bucket is chosen automatically from the module. Change it if you disagree, and pin a course that is on several specialisation lists to the one you want it to count for.</p>
        <div className="table-wrap">
          <table className="editable">
            <thead><tr><th>Module</th><th className="num">AU</th><th>Term</th><th>Counts in</th><th>Choose bucket</th><th>Pin to specialisation</th></tr></thead>
            <tbody>
              {audit.assignment.modules.map((m) => {
                const pinnable = m.specialisations.length > 0 && (m.bucketId === 'mpe' || m.bucketId === 'bde');
                return (
                  <tr key={m.moduleId} className={m.state === 'planned' ? 'planned' : ''}>
                    <td><b>{m.code || '—'}</b> {m.title}<div className="hint">{m.note}</div></td>
                    <td className="num">{m.au}</td>
                    <td>{m.termLabel}{m.state === 'planned' ? ' (planned)' : ''}</td>
                    <td>{labelOf(m.bucketId)}{m.overridden && <span className="pill" style={{ marginLeft: 6 }}>your choice</span>}</td>
                    <td>
                      <select
                        aria-label={`Bucket for ${m.code || m.title}`}
                        value={plan.plan.bucketOverrides[m.moduleId] ?? ''}
                        disabled={editor.busy}
                        onChange={(e) => {
                          const chosen = e.target.value || null; // read now: the select is reset before the edit runs
                          void editor.run((cur) => services.audit.setBucket(cur as NonNullable<typeof cur>, m.moduleId, chosen));
                        }}
                      >
                        <option value="">Automatic</option>
                        {choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                      </select>
                    </td>
                    <td>
                      {pinnable ? (
                        <select
                          aria-label={`Specialisation for ${m.code}`}
                          value={plan.plan.specialisationOverrides[m.moduleId] ?? ''}
                          disabled={editor.busy}
                          onChange={(e) => {
                            const chosen = e.target.value || null;
                            void editor.run((cur) => services.audit.setSpecialisation(cur as NonNullable<typeof cur>, m.moduleId, chosen));
                          }}
                        >
                          <option value="">Best fit</option>
                          {m.specialisations.map((id) => <option key={id} value={id}>{programme.specialisations.find((s) => s.id === id)?.name ?? id}</option>)}
                        </select>
                      ) : <span className="hint">—</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {audit.assignment.ignored.length > 0 && (
          <details style={{ marginTop: 10 }}>
            <summary><b>{audit.assignment.ignored.length} module{audit.assignment.ignored.length === 1 ? '' : 's'} not counted</b></summary>
            <ul className="plain">{audit.assignment.ignored.map((i) => <li key={i.module.id}><b>{i.module.code || i.module.title}</b> in {i.term.label}: {i.reason}</li>)}</ul>
          </details>
        )}
      </section>
    </>
  );
}
