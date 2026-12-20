import { useEffect, useMemo, useState } from 'react';
import type { AuditReport, ChoiceStatus } from '../../app/services/AuditService';
import type { BucketProgress, SpecAudit } from '../../domain/audit';
import { patternLabel } from '../../domain/requirements';
import { fmtAU } from '../format';
import { useAppData } from '../AppData';
import { programme, services } from '../services';
import { SuggestPanel } from './SuggestPanel';
import { useEditor } from './planner/useEditor';
import { Icon } from '../components/Icon';

const fmt = fmtAU;

function BucketRow({ b, depth = 0 }: { b: BucketProgress; depth?: number }) {
  const earnedPct = b.required > 0 ? Math.min(100, (b.earned / b.required) * 100) : b.earned > 0 ? 100 : 0;
  const plannedPct = b.required > 0 ? Math.min(100, (b.planned / b.required) * 100) : b.planned > 0 ? 100 : 0;
  const met = b.shortfall === 0;
  const over = b.planned > b.required;
  return (
    <>
      <div className={`bucket-row ${depth ? 'bucket-child' : ''}`}>
        <div className="bucket-head">
          <b>{b.label}</b>
          <span className={`bucket-figure ${met ? 'text-ok' : 'text-bad'}`}>
            {met && <Icon name="check" size={15} />}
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

function SpecCard({ s, min, busy, onToggle, showingSuggestion }: { s: SpecAudit; min: { minCourses: number; minAU: number }; busy: boolean; onToggle(): void; showingSuggestion: boolean }) {
  const status = s.awardedNow
    ? { text: 'Can be awarded now', cls: 'pill-done' }
    : s.achievable
      ? { text: showingSuggestion ? 'Suggested: would be awarded' : 'Will be awarded when your plan is done', cls: 'pill-done' }
      : s.chosenShort
        ? { text: 'Chosen, but the plan cannot award it yet', cls: 'pill-warn' }
        : s.leftOut
          ? { text: 'Meets the minimums but left out', cls: 'pill-warn' }
          : { text: 'Not yet', cls: '' };
  const c = s.standing;
  return (
    <div className="spec-card">
      <div className="bucket-head">
        <label className="check"><input type="checkbox" checked={s.chosen} disabled={busy} onChange={onToggle} aria-label={`Aim for ${s.name}`} /> <b>{s.name}</b></label>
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

/** One requirement with several ways to meet it (for example 135 AU or 136 AU): each way, how far along it is, and which is met or nearest. */
function ChoiceCard({ c }: { c: ChoiceStatus }) {
  const met = c.chosen !== null;
  return (
    <div className="choice-card">
      <div className="bucket-head">
        <b>{c.label}</b>
        <span className={`pill ${met ? 'pill-done' : 'pill-warn'}`}>{met ? 'Met' : 'Not met yet'}</span>
      </div>
      <ul className="plain choice-paths">
        {c.paths.map((p) => (
          <li key={p.id} className={`choice-path${p.met ? ' met' : ''}`}>
            <span className={`choice-mark ${p.met ? 'text-ok' : ''}`} aria-hidden="true">{p.met ? <Icon name="check" size={15} /> : '○'}</span>{' '}
            <b>{p.label}</b>
            {p.met && c.chosen === p.id && <span className="hint"> · met</span>}
            {!met && c.closest === p.id && <span className="pill"> closest</span>}
            {p.items.map((it, i) => (
              <div key={i} className="hint">{it.progress ? `${fmt(it.progress.have)} of ${fmt(it.progress.need)} ${it.progress.unit}` : it.message}</div>
            ))}
          </li>
        ))}
      </ul>
      {!met && c.fixHint && <div className="hint">{c.fixHint}</div>}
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
      setError(null);
      return;
    }
    let alive = true;
    services.audit
      .audit(plan.plan, settings.effective)
      .then((r) => {
        if (!alive) return;
        setReport(r);
        setError(null);
      })
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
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
  const slotRule = audit.rules.slotRule;
  const levelRule = slotRule?.levels[0];
  const levelLabel = (l: number) => (levelRule ? patternLabel(levelRule.pattern.replace(/\d/, String(l))) : `level ${l}`);
  const spec = { minCourses: audit.specRules.minCourses, minAU: audit.specRules.minAU, maxAwarded: audit.specRules.maxAwarded };
  const above = audit.totalPlanned > audit.totalRequired;
  const iccParent = (() => {
    const leaf = Object.values(programme.typeMap).find((t) => t.type === 'ICC')?.bucketId;
    const walk = (bs: typeof programme.buckets): (typeof programme.buckets)[number] | undefined => {
      for (const b of bs) {
        if (b.children?.some((k) => k.id === leaf)) return b;
        const deeper = b.children ? walk(b.children) : undefined;
        if (deeper) return deeper;
      }
      return undefined;
    };
    return leaf ? walk(programme.buckets) : undefined;
  })();
  const iccSentence = iccParent ? ` ${iccParent.label} (${(iccParent.children ?? []).map((k) => k.label).join(', ')}) must be cleared in full.` : '';
  const names = (ids: string[]) => ids.map((id) => audit.specs.find((x) => x.id === id)?.name ?? id).join(' + ');
  const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

  return (
    <>
      <section className="page-head audit-head">
        <div className="page-head-text">
          <h2 className="page-title">Degree audit</h2>
          <p className="hint audit-lede">
            {fmt(audit.totalPlanned)} AU counted with your plan ({fmt(audit.totalEarned)} earned) against a minimum of {audit.totalRequired}
            {(audit.rules.alternativeAU.get('*')?.length ?? 0) > 1 ? ` (${(audit.rules.alternativeAU.get('*') ?? []).join(' or ')}, depending on the way you meet it: see below)` : ''}
            {above ? '. Being above the minimum is fine.' : '.'} Each bucket needs its own minimum: extra AU in one bucket never makes up for a shortfall in another.{iccSentence}
          </p>
        </div>
      </section>

      {hard.length === 0 ? (
        <div className="issues issues-ok">
          <p className="issues-line"><span className="text-ok"><Icon name="check" size={16} /></span><b>Your plan meets every bucket minimum.</b></p>
        </div>
      ) : (
        <div className="issues issues-bad" role="status">
          <p className="issues-line">
            <span className="text-bad"><Icon name="alert" size={16} /></span>
            <b>{hard.length} requirement{hard.length === 1 ? '' : 's'} not met by the plan</b>
          </p>
          <ul className="plain issue-list">{hard.map((u, i) => <li key={i}>{u.message} {u.hint && <span className="hint">{u.hint}</span>}</li>)}</ul>
        </div>
      )}
      {soft.length > 0 && (
        <details className="issues">
          <summary className="issues-line">
            <span className="text-warn"><Icon name="alert" size={16} /></span>
            <span><b>{soft.length} suggestion{soft.length === 1 ? '' : 's'}</b> <span className="hint">These do not stop graduation.</span></span>
          </summary>
          <ul className="plain issue-list">{soft.map((u, i) => <li key={i}>{u.message} {u.hint && <span className="hint">{u.hint}</span>}</li>)}</ul>
        </details>
      )}
      {editor.error && <div className="alert alert-bad">{editor.error}</div>}

      {report.choices.length > 0 && (
        <section className="card">
          <h2>Choices in your degree</h2>
          <p className="hint">Some requirements can be met in more than one way. Meeting any one way is enough; until one is met, the closest is marked.</p>
          {report.choices.map((c) => <ChoiceCard key={c.id} c={c} />)}
        </section>
      )}

      <section className="card">
        <h2>Progress by bucket</h2>
        <p className="hint">The solid part is earned; the lighter part is what your plan adds.</p>
        <div className="buckets-list">{audit.buckets.map((b) => <BucketRow key={b.id} b={b} />)}</div>
      </section>

      {audit.assignment.mpeSlots.length > 0 && (
      <section className="card">
        <h2>MPEs</h2>
        <p className="hint">{slotRule ? `To graduate you need ${slotRule.count} MPE courses${levelRule ? ` with at least ${levelRule.n} of them ${patternLabel(levelRule.pattern)}` : ''}.` : ''} The slot labels below are only a guide, and they fill up on their own as you work toward a specialisation. Extra MPEs count as BDE once all the slots are filled.</p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Guide</th><th>Usually</th><th>Course</th><th>Status</th></tr></thead>
            <tbody>
              {audit.assignment.mpeSlots.map((s) => (
                <tr key={s.slotId}>
                  <td className="code">{s.slotId}</td>
                  <td>{s.allowedLevels.map(levelLabel).join(' or ')}</td>
                  <td>{s.occupant ? (s.occupant.placeholder ? <i>empty placeholder</i> : <><b>{s.occupant.code}</b> {s.occupant.title}</>) : <i>nothing yet</i>}</td>
                  <td>{s.occupant === null ? <span className="text-bad">Needs a course</span> : s.occupant.placeholder ? <span className="text-warn">To fill</span> : s.occupant.state === 'earned' ? <span className="text-ok">Earned</span> : 'Planned'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      )}

      {audit.specs.length > 0 && (
      <section className="card">
        <h2>Specialisations</h2>
        <p className="hint">
          Each needs at least {spec.minCourses} courses and {spec.minAU} AU from its list, whether the courses count as MPE or BDE. A course counts toward at most one awarded
          specialisation, and you can earn up to {spec.maxAwarded}. <b>You make the final call:</b> tick the ones you are aiming for. The audit only suggests.
        </p>
        <div className="suggest-box">
          {audit.chosen.length === 0 ? (
            <span>You have not chosen yet. {names(audit.suggestion.awarded) ? <>Suggestion: <b>{names(audit.suggestion.awarded)}</b>.</> : 'No specialisation can be awarded from the plan yet.'}</span>
          ) : (
            <span>You are aiming for <b>{names(audit.chosen)}</b>.{audit.chosenOverLimit ? ` (At most ${spec.maxAwarded} can be awarded.)` : ''} {sameSet(audit.suggestion.awarded, audit.chosen) || audit.suggestion.awarded.length === 0 ? '' : <>The audit would suggest <b>{names(audit.suggestion.awarded)}</b> instead.</>}</span>
          )}
          {audit.suggestion.awarded.length > 0 && !sameSet(audit.suggestion.awarded, audit.chosen) && (
            <button className="btn btn-sm" disabled={editor.busy} onClick={() => void editor.run((cur) => services.audit.setTargetSpecialisations(cur as NonNullable<typeof cur>, audit.suggestion.awarded))}>Use the suggestion</button>
          )}
          {audit.chosen.length > 0 && (
            <button className="btn btn-sm" disabled={editor.busy} onClick={() => void editor.run((cur) => services.audit.setTargetSpecialisations(cur as NonNullable<typeof cur>, []))}>Clear my choice</button>
          )}
          {audit.suggestion.alternatives.length > 1 && <div className="hint">Other sets that would also work: {audit.suggestion.alternatives.filter((x) => !sameSet(x, audit.suggestion.awarded)).map((x) => names(x)).join('; ')}.</div>}
        </div>
        <div className="spec-grid">
          {audit.specs.map((s) => (
            <SpecCard
              key={s.id}
              s={s}
              min={spec}
              busy={editor.busy}
              showingSuggestion={audit.showingSuggestion}
              onToggle={() => {
                const next = s.chosen ? audit.chosen.filter((id) => id !== s.id) : [...audit.chosen, s.id];
                void editor.run((cur) => services.audit.setTargetSpecialisations(cur as NonNullable<typeof cur>, next));
              }}
            />
          ))}
        </div>
      </section>

      )}

      <SuggestPanel editor={editor} />

      <details className="card disclosure">
        <summary>
          <h2>How each module is counted</h2>
          <span className="hint">{audit.assignment.modules.length} modules. Open to change which bucket or specialisation a module counts for.</span>
          <span className="disclosure-icon"><Icon name="chevronDown" /></span>
        </summary>
        <p className="hint">The bucket is chosen automatically from the module. Change it if you disagree, and pin a course that is on several specialisation lists to the one you want it to count for.</p>
        <div className="table-wrap">
          <table className="editable">
            <thead><tr><th>Module</th><th className="num">AU</th><th>Term</th><th>Counts in</th><th>Choose bucket</th><th>Pin to specialisation</th></tr></thead>
            <tbody>
              {audit.assignment.modules.map((m) => {
                const wildcard = m.exchange?.wildcard === true; // an exchange MPE with no NTU course: pin it to count for a specialisation
                const pinnable = (m.specialisations.length > 0 || wildcard) && (m.bucketId === 'mpe' || m.bucketId === 'bde');
                const pinOptions = wildcard ? programme.specialisations.map((x) => x.id) : m.specialisations;
                return (
                  <tr key={m.moduleId} className={m.state === 'planned' ? 'planned' : ''}>
                    <td><b>{m.code || '—'}</b> {m.title}{m.exchange && <span className="pill" style={{ marginLeft: 6 }}>{m.exchange.generic ? 'exchange, generic MPE' : 'exchange'}</span>}<div className="hint">{m.note}</div></td>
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
                          aria-label={`Specialisation for ${m.code || m.title}`}
                          value={plan.plan.specialisationOverrides[m.moduleId] ?? ''}
                          disabled={editor.busy}
                          onChange={(e) => {
                            const chosen = e.target.value || null;
                            void editor.run((cur) => services.audit.setSpecialisation(cur as NonNullable<typeof cur>, m.moduleId, chosen));
                          }}
                        >
                          <option value="">Best fit</option>
                          {pinOptions.map((id) => <option key={id} value={id}>{programme.specialisations.find((s) => s.id === id)?.name ?? id}</option>)}
                        </select>
                      ) : <span className="hint">—</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {audit.exchangeExcluded.length > 0 && (
          <div className="alert alert-warn small" style={{ marginTop: 10 }}>
            <b>Exchange modules not counted:</b>
            <ul className="plain">{audit.exchangeExcluded.map((x) => <li key={x.mapping.id}>{x.mapping.hostCode} ({x.mapping.hostAU} AU): {x.reason}</li>)}</ul>
          </div>
        )}
        {audit.assignment.ignored.length > 0 && (
          <details style={{ marginTop: 10 }}>
            <summary><b>{audit.assignment.ignored.length} module{audit.assignment.ignored.length === 1 ? '' : 's'} not counted</b></summary>
            <ul className="plain">{audit.assignment.ignored.map((i) => <li key={i.module.id}><b>{i.module.code || i.module.title}</b> in {i.term.label}: {i.reason}</li>)}</ul>
          </details>
        )}
      </details>
    </>
  );
}
