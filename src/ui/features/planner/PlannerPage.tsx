import { Icon } from '../../components/Icon';
import { Menu } from '../../components/Menu';
import { useEffect, useMemo, useState } from 'react';
import { REGULAR_SLOTS, type ExchangeMapping, type ExchangeStatus, type Grade, type ModuleDef, type PlanModule, type RegularSlot, type Term } from '../../../domain/model';
import { orderTerms } from '../../../domain/plan/termOrder';
import { termAU } from '../../../domain/plan/load';
import { placeholderKind, slotFit, suggestForPlaceholder } from '../../../domain/plan/slotFit';
import { ruleParams } from '../../../domain/requirements';
import type { PlanReport } from '../../../app/services/PlannerService';
import { useAppData } from '../../AppData';
import { programme, services } from '../../services';
import { PrereqDialog } from '../../components/PrereqDialog';
import { ExchangeDialog, type ExchangeTarget } from './ExchangeDialog';
import { SpecialTermDialog } from './SpecialTermDialog';
import { ModuleDialog, type DialogResult, type DialogTarget } from './ModuleDialog';
import { TermCard } from './TermCard';
import { useEditor } from './useEditor';

type Entry = { kind: 'term'; term: Term } | { kind: 'empty'; slot: RegularSlot } | { kind: 'heading'; year: number };

/** Year headings, every regular slot (present or empty), and each special term directly after the term it follows. */
function layout(terms: Term[]): Entry[] {
  const ordered = orderTerms(terms);
  const out: Entry[] = [];
  const firstRegular = ordered.findIndex((t) => t.kind === 'regular');
  const loose = ordered.slice(0, firstRegular < 0 ? ordered.length : firstRegular).filter((t) => t.kind === 'special');
  loose.forEach((term) => out.push({ kind: 'term', term }));
  for (const slot of REGULAR_SLOTS) {
    if (slot.endsWith('S1')) out.push({ kind: 'heading', year: Number(slot[1]) });
    const i = ordered.findIndex((t) => t.slot === slot);
    if (i < 0) {
      out.push({ kind: 'empty', slot });
      continue;
    }
    out.push({ kind: 'term', term: ordered[i] as Term });
    for (let j = i + 1; j < ordered.length && ordered[j]?.kind === 'special'; j++) out.push({ kind: 'term', term: ordered[j] as Term });
  }
  return out;
}

export function PlannerPage({ goImport }: { goImport(): void }) {
  const { ready, plan, settings, error: loadError } = useAppData();
  const editor = useEditor();
  const [catalogue, setCatalogue] = useState<ModuleDef[]>([]);
  const [catalogueError, setCatalogueError] = useState<string | null>(null);
  const [report, setReport] = useState<PlanReport | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [specialDialog, setSpecialDialog] = useState<{ after?: string } | null>(null);
  const [exchangeDialog, setExchangeDialog] = useState<ExchangeTarget | null>(null);
  const [prereqFor, setPrereqFor] = useState<{ code: string; moduleId: string } | null>(null);

  const revision = plan?.revision ?? null;
  // The catalogue includes the plan's hand-typed modules, so it is reloaded when the plan changes.
  useEffect(() => {
    let alive = true;
    services.catalogue
      .load()
      .then((m) => {
        if (!alive) return;
        setCatalogue(m);
        setCatalogueError(null);
      })
      .catch((e: unknown) => {
        if (alive) setCatalogueError(`Module list could not load: ${e instanceof Error ? e.message : String(e)}`);
      });
    return () => {
      alive = false;
    };
  }, [revision]);
  const catalogueMap = useMemo(() => new Map(catalogue.map((m) => [m.code.toUpperCase(), m] as const)), [catalogue]);

  useEffect(() => {
    if (!plan) {
      setReport(null);
      setReportError(null);
      return;
    }
    let alive = true;
    services.planner
      .report(plan.plan, settings.effective)
      .then((r) => {
        if (!alive) return;
        setReport(r);
        setReportError(null);
      })
      .catch((e: unknown) => {
        if (alive) setReportError(`Plan checks could not run: ${e instanceof Error ? e.message : String(e)}`);
      });
    return () => {
      alive = false;
    };
  }, [plan, settings]);

  const pace = useMemo(() => (plan ? services.gpa.paceByTerm(plan.plan) : new Map()), [plan]);
  const entries = useMemo(() => (plan ? layout(plan.plan.terms) : []), [plan]);

  if (!ready) return <p className="hint">Loading…</p>;
  if (loadError) return <div className="alert alert-bad">{loadError}</div>;

  const { run, busy } = editor;

  async function fillTemplate() {
    let added = 0;
    let skipped = 0;
    let present = 0;
    const err = await run(async (cur) => {
      const { saved, fill } = await services.planner.applyTemplate(cur);
      added = fill.added;
      skipped = fill.skippedSlots.length;
      present = fill.alreadyPresent.length;
      return saved;
    });
    if (!err) {
      setNotice(
        added === 0
          ? 'Nothing to add: every semester already has modules.'
          : `Added ${added} planned module${added === 1 ? '' : 's'} from the recommended schedule` +
              (skipped ? `; ${skipped} semester${skipped === 1 ? ' was' : 's were'} left alone because ${skipped === 1 ? 'it already has' : 'they already have'} modules` : '') +
              (present ? `; ${present} module${present === 1 ? '' : 's'} you already have ${present === 1 ? 'was' : 'were'} not added again` : '') +
              '.',
      );
    }
  }

  function onDrop(termId: string, transferredId: string) {
    const id = dragging ?? (transferredId || null);
    setDragging(null);
    if (!id) return;
    const from = plan?.plan.terms.find((t) => t.modules.some((m) => m.id === id));
    if (!from || from.id === termId) return;
    void run((cur) => services.planner.moveModule(cur as NonNullable<typeof cur>, id, termId));
  }

  function removeModule(term: Term, m: PlanModule) {
    if (!window.confirm(`Remove ${m.code || m.title || 'this module'} from ${term.label}?`)) return;
    void run((cur) => services.planner.removeModule(cur as NonNullable<typeof cur>, m.id));
  }

  function removeExchange(x: ExchangeMapping) {
    if (!window.confirm(`Remove the exchange module ${x.hostCode}?`)) return;
    void run((cur) => services.planner.removeExchange(cur as NonNullable<typeof cur>, x.id));
  }

  function changeExchange(x: ExchangeMapping, change: { status?: ExchangeStatus; grade?: '' | 'Pass' | 'Fail' }) {
    const input = {
      termId: x.termId,
      hostCode: x.hostCode,
      hostTitle: x.hostTitle,
      hostAU: x.hostAU,
      target: x.target,
      status: change.status ?? x.status,
      grade: change.grade !== undefined ? change.grade : (x.grade ?? ''),
    };
    void run((cur) => services.planner.updateExchange(cur as NonNullable<typeof cur>, x.id, input));
  }

  function removeTerm(term: Term) {
    const n = term.modules.length;
    const msg = n === 0 ? `Delete ${term.label}?` : `Delete ${term.label} and the ${n} module${n === 1 ? '' : 's'} in it? This cannot be undone here (the previous version is kept as a backup).`;
    if (!window.confirm(msg)) return;
    void run((cur) => services.planner.removeTerm(cur as NonNullable<typeof cur>, term.id));
  }

  async function submitDialog(target: DialogTarget, r: DialogResult): Promise<string | null> {
    if (target.mode === 'add') {
      return run((cur) => services.planner.addModule(cur as NonNullable<typeof cur>, r.toTermId || target.termId, r.input, r.manual), { silent: true });
    }
    const err = await run((cur) => services.planner.updateModule(cur as NonNullable<typeof cur>, target.module.id, r.input, r.manual), { silent: true });
    if (err) return err;
    if (r.toTermId !== target.termId) {
      return run((cur) => services.planner.moveModule(cur as NonNullable<typeof cur>, target.module.id, r.toTermId), { silent: true });
    }
    return null;
  }

  const hasSchedule = programme.template.length > 0;
  const internship = ruleParams(programme, settings.effective).internship;
  const internshipName: string | null = internship ? internship.name ?? 'the internship' : null;
  if (!plan) {
    return (
      <section className="card">
        <h2>Start your plan</h2>
        <p className="hint">
          Lay out your degree semester by semester. {hasSchedule ? `Start from the recommended ${programme.name} schedule, begin with empty semesters, or import what you have already taken.` : `${programme.name} has no recommended schedule, so begin with empty semesters or import what you have already taken.`}
        </p>
        <div className="row" style={{ marginTop: 12 }}>
          {hasSchedule && <button className="btn btn-primary" disabled={busy} onClick={() => void fillTemplate()}>Start from the recommended schedule</button>}
          <button className={hasSchedule ? 'btn' : 'btn btn-primary'} disabled={busy} onClick={() => void run((cur) => services.planner.startBlank(cur))}>Start with empty semesters</button>
          <button className="btn btn-quiet" onClick={goImport}>Import a transcript</button>
        </div>
        {editor.error && <div className="alert alert-bad" style={{ marginTop: 10 }}>{editor.error}</div>}
      </section>
    );
  }

  const terms = plan.plan.terms;
  const orderedTerms = orderTerms(terms);
  const all = terms.reduce((a, t) => a + termAU(t).total, 0);
  const done = terms.reduce((a, t) => a + termAU(t).completed, 0);
  const problems = (report?.results ?? []).filter((r) => r.severity !== 'pass');
  const target = dialog;
  const emptyPlace = target?.mode === 'edit' ? placeholderKind(target.module) : null;
  const slot = emptyPlace
    ? {
        kind: emptyPlace,
        fit: (m: ModuleDef) => slotFit(programme, emptyPlace, m),
        suggestions: suggestForPlaceholder(programme, emptyPlace, catalogue, new Set(terms.flatMap((t) => t.modules.map((m) => m.code.toUpperCase()))), 8),
      }
    : null;
  const dialogManual = target?.mode === 'edit' ? plan.plan.manualModules.find((m) => m.code.toUpperCase() === target.module.code.toUpperCase()) ?? null : null;

  return (
    <>
      <section className="page-head planner-head" data-tour="planner-head">
        <div className="page-head-text">
          <h2 className="page-title">Your plan</h2>
          <p className="hint">
            {all} of {programme.totalAU} AU placed · {done} AU completed · {terms.length} semester{terms.length === 1 ? '' : 's'}. Drag a module to move it.
          </p>
          <div className="progress page-progress" role="img" aria-label={`${all} of ${programme.totalAU} AU placed, ${done} completed`}>
            <div className="progress-fill" style={{ width: `${Math.min(100, (all / Math.max(1, programme.totalAU)) * 100)}%`, opacity: 0.35 }} />
            <div className="progress-fill progress-over" style={{ width: `${Math.min(100, (done / Math.max(1, programme.totalAU)) * 100)}%` }} />
          </div>
        </div>
        <div className="row">
          <button
            className="btn btn-primary"
            disabled={busy || terms.length === 0}
            title={terms.length === 0 ? 'Add a semester first' : 'Add a module to any semester'}
            onClick={() => setDialog({ mode: 'add', termId: (orderedTerms.find((t) => t.slot) ?? orderedTerms[0])?.id ?? '' })}
          >
            <Icon name="plus" size={16} />
            Add a module
          </button>
          <Menu
            label="More planning options"
            items={[
              { label: 'Add a special term…', onSelect: () => setSpecialDialog({}), disabled: busy },
              ...(hasSchedule ? [{ label: 'Fill empty semesters from the recommended schedule', onSelect: () => void fillTemplate(), disabled: busy }] : []),
              { label: 'Import a transcript…', onSelect: goImport },
            ]}
          />
        </div>
      </section>

      {editor.error && <div className="alert alert-bad" role="alert">{editor.error}</div>}
      {catalogueError && <div className="alert alert-bad" role="alert">{catalogueError}</div>}
      {reportError && <div className="alert alert-bad" role="alert">{reportError}</div>}
      {notice && (
        <div className="alert alert-info" role="status">
          {notice} <button className="link-btn" onClick={() => setNotice(null)}>Dismiss</button>
        </div>
      )}

      <section className={`issues ${problems.length === 0 ? 'issues-ok' : ''}`} aria-label="Plan checks" data-tour="checks">
        {problems.length === 0 ? (
          <p className="issues-line">
            <span className="text-ok"><Icon name="check" size={16} /></span>
            <span><b>No load, offering or prerequisite problems.</b> <span className="hint">The full degree check is on the Audit tab.</span></span>
          </p>
        ) : (
          <details open={problems.some((p) => p.severity === 'fail')}>
            <summary className="issues-line">
              <span className={problems.some((p) => p.severity === 'fail') ? 'text-bad' : 'text-warn'}><Icon name="alert" size={16} /></span>
              <span>
                <b>{problems.length} thing{problems.length === 1 ? '' : 's'} to look at</b>{' '}
                <span className="hint">
                  {problems.filter((p) => p.severity === 'fail').length} problem{problems.filter((p) => p.severity === 'fail').length === 1 ? '' : 's'}, {problems.filter((p) => p.severity === 'warn').length} warning{problems.filter((p) => p.severity === 'warn').length === 1 ? '' : 's'}. Nothing here blocks you.
                </span>
              </span>
            </summary>
            <ul className="plain issue-list">
              {problems.map((r, i) => (
                <li key={i}>
                  <b className={r.severity === 'fail' ? 'text-bad' : 'text-warn'}>{r.severity === 'fail' ? 'Problem' : 'Warning'}:</b> {r.message}
                  {r.fixHint && <span className="hint"> {r.fixHint}</span>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      <div className="planner-grid">
        {entries.map((e) => {
          if (e.kind === 'heading') return <h2 key={`h${e.year}`} className="year-head">Year {e.year}</h2>;
          if (e.kind === 'empty') {
            return (
              <button key={e.slot} className="term-empty" disabled={busy} onClick={() => void run((cur) => services.planner.addTerm(cur, e.slot))}>
                <Icon name="plus" size={16} />
                Add Year {e.slot[1]} Semester {e.slot[3]}
              </button>
            );
          }
          const t = e.term;
          return (
            <TermCard
              key={t.id}
              term={t}
              load={report?.loads[t.id]}
              issues={(report?.results ?? []).filter((r) => r.severity !== 'pass' && r.termIds.includes(t.id))}
              pace={pace.get(t.id)}
              catalogue={catalogueMap}
              busy={busy}
              dragging={dragging}
              onDragModule={setDragging}
              onDropModule={onDrop}
              exchange={plan.plan.exchangeMappings.filter((x) => x.termId === t.id)}
              internshipName={internshipName}
              onSetMode={(id, mode) => void run((cur) => services.planner.setTermMode(cur as NonNullable<typeof cur>, id, mode))}
              onAddExchange={(termId) => setExchangeDialog({ mode: 'add', termId })}
              onEditExchange={(mapping) => setExchangeDialog({ mode: 'edit', mapping })}
              onRemoveExchange={removeExchange}
              onExchangeChange={changeExchange}
              readiness={report?.readiness ?? {}}
              onShowPrereq={(moduleId, code) => setPrereqFor({ code, moduleId })}
              allTerms={orderedTerms}
              onMove={(id, toId) => void run((cur) => services.planner.moveModule(cur as NonNullable<typeof cur>, id, toId))}
              onAdd={(termId) => setDialog({ mode: 'add', termId })}
              onEdit={(term, module) => setDialog({ mode: 'edit', termId: term.id, module })}
              onRemoveModule={removeModule}
              onExpectedGrade={(id, g: Grade | '') => void run((cur) => services.planner.setExpectedGrade(cur as NonNullable<typeof cur>, id, g))}
              onOverload={(id, approved, cap) => void run((cur) => services.planner.setOverload(cur as NonNullable<typeof cur>, id, approved, cap))}
              onRename={(id, label) => void run((cur) => services.planner.renameTerm(cur as NonNullable<typeof cur>, id, label))}
              onAddSpecial={(id) => setSpecialDialog({ after: id })}
              onRemoveTerm={removeTerm}
            />
          );
        })}
      </div>

      {specialDialog && (
        <SpecialTermDialog
          terms={orderedTerms}
          {...(specialDialog.after ? { initialAfter: specialDialog.after } : {})}
          onSubmit={(afterId, label) => run((cur) => services.planner.addSpecialTerm(cur as NonNullable<typeof cur>, afterId, label), { silent: true })}
          onClose={() => setSpecialDialog(null)}
        />
      )}
      {exchangeDialog && (
        <ExchangeDialog
          key={exchangeDialog.mode === 'edit' ? exchangeDialog.mapping.id : `add-${exchangeDialog.termId}`}
          target={exchangeDialog}
          terms={orderedTerms}
          catalogue={catalogue}
          onSubmit={(input) =>
            run(
              (cur) =>
                exchangeDialog.mode === 'edit'
                  ? services.planner.updateExchange(cur as NonNullable<typeof cur>, exchangeDialog.mapping.id, input)
                  : services.planner.addExchange(cur as NonNullable<typeof cur>, input),
              { silent: true },
            )
          }
          onClose={() => setExchangeDialog(null)}
        />
      )}
      {prereqFor && <PrereqDialog code={prereqFor.code} moduleId={prereqFor.moduleId} onClose={() => setPrereqFor(null)} />}
      {target && (
        <ModuleDialog
          key={target.mode === 'edit' ? target.module.id : `add-${target.termId}`}
          target={target}
          terms={orderedTerms}
          catalogue={catalogue}
          typeOverrides={settings.effective.typeOverrides}
          manualDef={dialogManual}
          slot={slot}
          onSubmit={(r) => submitDialog(target, r)}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}
