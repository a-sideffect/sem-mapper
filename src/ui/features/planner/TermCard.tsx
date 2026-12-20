import { useEffect, useState } from 'react';
import { ALL_GRADES, type ExchangeMapping, type ExchangeStatus, type Grade, type ModuleDef, type PlanModule, type Term, type TermMode } from '../../../domain/model';
import { choiceOfOffering, describeOffering, offeredIn, semesterOfSlot } from '../../../domain/plan/offering';
import type { TermLoad } from '../../../domain/plan/load';
import type { PaceComparison, PlannedGpa } from '../../../domain/gpa';
import type { RuleResult } from '../../../domain/rules/Rule';
import type { Readiness } from '../../../domain/prereq';
import { READINESS_ICON, READINESS_WORD } from '../../components/PrereqDialog';

export interface TermCardProps {
  term: Term;
  load: TermLoad | undefined;
  /** Rule findings (warn / fail) that mention this term. */
  issues: RuleResult[];
  pace: { planned: PlannedGpa; pace: PaceComparison } | undefined;
  catalogue: ReadonlyMap<string, ModuleDef>;
  busy: boolean;
  dragging: string | null;
  onDragModule(moduleId: string | null): void;
  onDropModule(termId: string, transferredId: string): void;
  onAdd(termId: string): void;
  /** Exchange host modules in this term. */
  exchange: ExchangeMapping[];
  onSetMode(termId: string, mode: TermMode): void;
  /** What the programme calls its internship ("the internship"), or null when it has none: then there is no internship semester to choose. */
  internshipName: string | null;
  onAddExchange(termId: string): void;
  onEditExchange(mapping: ExchangeMapping): void;
  onRemoveExchange(mapping: ExchangeMapping): void;
  onExchangeChange(mapping: ExchangeMapping, change: { status?: ExchangeStatus; grade?: '' | 'Pass' | 'Fail' }): void;
  /** Prerequisite check of each planned module, by module id. */
  readiness: Record<string, Readiness>;
  onShowPrereq(moduleId: string, code: string): void;
  /** Every term, in order, for the per-row move control. */
  allTerms: Pick<Term, 'id' | 'label' | 'slot'>[];
  onMove(moduleId: string, toTermId: string): void;
  onEdit(term: Term, module: PlanModule): void;
  onRemoveModule(term: Term, module: PlanModule): void;
  onExpectedGrade(moduleId: string, grade: Grade | ''): void;
  onOverload(termId: string, approved: boolean, cap: number | null): void;
  onRename(termId: string, label: string): void;
  onAddSpecial(termId: string): void;
  onRemoveTerm(term: Term): void;
}

const fmt = (n: number) => n.toFixed(2);

const BUCKET_WORDS: Record<string, string> = { core: 'Core', mpe: 'MPE', 'generic-mpe': 'Generic MPE', bde: 'BDE', icc: 'ICC' };
const targetLabel = (x: ExchangeMapping): string => (x.target.kind === 'equivalent' ? `= ${x.target.code}` : (BUCKET_WORDS[x.target.bucket] ?? x.target.bucket));

function paceText(p: PaceComparison): { kind: 'ok' | 'bad' | 'hint'; text: string } {
  switch (p.kind) {
    case 'no-target':
      return { kind: 'hint', text: 'Set a target CGPA and remaining AU in the Tracker to compare this term with the pace you need.' };
    case 'no-grades':
      return { kind: 'hint', text: 'Pick expected grades for the planned modules to see how this term compares with the pace you need.' };
    case 'no-points':
      return { kind: 'hint', text: 'The planned modules do not add graded AU to your CGPA (S/U, pass/fail, exempted).' };
    case 'no-planned':
      return { kind: 'hint', text: '' };
    case 'on-track':
      return { kind: 'ok', text: `Planned GPA ${fmt(p.plannedGpa)} against the pace you need, ${fmt(p.required)}: on track (+${fmt(p.margin)}).` };
    case 'behind':
      return { kind: 'bad', text: `Planned GPA ${fmt(p.plannedGpa)} against the pace you need, ${fmt(p.required)}: behind by ${fmt(p.margin)}. Consider stronger grades or fewer S/U here.` };
  }
}

function loadText(load: TermLoad): string {
  const cap = load.effectiveCap === null ? 'no limit set' : `limit ${load.effectiveCap}`;
  return `${load.totalAU} AU · ${cap}`;
}

function ModuleRow(props: {
  term: Term;
  m: PlanModule;
  flagged: RuleResult | undefined;
  def: ModuleDef | undefined;
  busy: boolean;
  dragging: string | null;
  onDragModule(id: string | null): void;
  allTerms: Pick<Term, 'id' | 'label' | 'slot'>[];
  readiness: Readiness | undefined;
  onShowPrereq(): void;
  onMove(toTermId: string): void;
  onEdit(): void;
  onRemove(): void;
  onExpectedGrade(grade: Grade | ''): void;
}) {
  const { term, m, flagged, def, busy } = props;
  const planned = m.status === 'planned';
  const expected = m.expectedGrade ?? '';
  const gradeOptions = ALL_GRADES.filter((g) => (m.gradingType === 'pass-fail' ? g === 'Pass' || g === 'Fail' || g === 'LOA' || g === 'MC' || g === 'Exempted' : g !== 'Pass' && g !== 'Fail'));
  const sem = term.kind === 'regular' && term.slot ? semesterOfSlot(term.slot) : null;
  const offerFlag = def && sem ? offeredIn(def.offering, sem) : null;
  return (
    <li
      className={`mod ${planned ? 'mod-planned' : 'mod-done'} ${props.dragging === m.id ? 'mod-dragging' : ''} ${flagged ? (flagged.severity === 'fail' ? 'mod-fail' : 'mod-warn') : ''}`}
      draggable={!busy}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', m.id);
        e.dataTransfer.effectAllowed = 'move';
        // Changing the page synchronously inside dragstart can cancel the drag in Chrome, so update state a moment later.
        window.setTimeout(() => props.onDragModule(m.id), 0);
      }}
      onDragEnd={() => props.onDragModule(null)}
      data-module-id={m.id}
    >
      <span className="grip" aria-hidden="true" title="Drag to another semester">⋮⋮</span>
      <div className="mod-main">
        <div className="mod-top">
          <b className="mod-code">{m.code || '—'}</b>
          <span className="mod-title">{m.title || (m.code ? '' : 'Empty slot')}</span>
        </div>
        <div className="mod-meta">
          <span className="pill">{m.au} AU</span>
          <span className="pill">{m.type}</span>
          {m.part !== undefined && <span className="pill">part {m.part}</span>}
          {m.gradingType === 'pass-fail' && <span className="pill">pass/fail</span>}
          {planned && def && choiceOfOffering(def.offering) !== 'unknown' && <span className={`pill ${offerFlag === 'no' ? 'pill-bad' : offerFlag === 'tbc' ? 'pill-warn' : ''}`} title="Offering according to the catalogue (indicative)">{describeOffering(def.offering)}</span>}
          {m.typeAssumed && <span className="tag-warn" title="The type was not recognised on import. Edit the module to choose one.">⚠ type assumed</span>}
          {!planned && <span className="pill pill-done">{m.grade ?? '—'}</span>}
          {props.readiness && (
            <button className={`ready ready-${props.readiness}`} onClick={props.onShowPrereq} aria-label={`${READINESS_WORD[props.readiness]}: ${m.code}. Show prerequisites`} title={`${READINESS_WORD[props.readiness]}. Click for details`}>
              {READINESS_ICON[props.readiness]} prereqs
            </button>
          )}
        </div>
        {flagged && <div className={`mod-flag ${flagged.severity === 'fail' ? 'text-bad' : 'text-warn'}`}>{flagged.message}</div>}
      </div>
      <div className="mod-actions">
        {planned && (
          <select aria-label={`Expected grade for ${m.code || m.title}`} className="grade-select" value={expected} disabled={busy} onChange={(e) => props.onExpectedGrade(e.target.value as Grade | '')}>
            <option value="">Grade?</option>
            {gradeOptions.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        )}
        <select aria-label={`Move ${m.code || m.title} to another semester`} className="move-select" value="" disabled={busy} onChange={(e) => e.target.value && props.onMove(e.target.value)}>
          <option value="">Move…</option>
          {props.allTerms.filter((t) => t.id !== term.id).map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
        <button className="icon-btn" aria-label={`Edit ${m.code || m.title}`} title="Edit" onClick={props.onEdit} disabled={busy}>✎</button>
        <button className="icon-btn" aria-label={`Remove ${m.code || m.title}`} title="Remove" onClick={props.onRemove} disabled={busy}>✕</button>
      </div>
    </li>
  );
}

export function TermCard(p: TermCardProps) {
  const { term, load } = p;
  const [over, setOver] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [label, setLabel] = useState(term.label);
  const [capText, setCapText] = useState(term.overloadCap === null ? '' : String(term.overloadCap));
  useEffect(() => setCapText(term.overloadCap === null ? '' : String(term.overloadCap)), [term.overloadCap]);
  useEffect(() => setLabel(term.label), [term.label]);

  const flaggedByModule = new Map<string, RuleResult>();
  // Prerequisite findings are shown by each module's own badge, so they do not also colour the row.
  for (const r of p.issues) if (r.ruleId !== 'prereq-readiness') for (const id of r.moduleIds) if (!flaggedByModule.has(id)) flaggedByModule.set(id, r);
  const termLevel = p.issues.filter((r) => r.moduleIds.length === 0);
  const pace = p.pace ? paceText(p.pace.pace) : null;

  const pct = load && load.effectiveCap ? Math.min(100, (load.totalAU / load.effectiveCap) * 100) : 0;
  const droppable = p.dragging !== null;

  function commitCap() {
    const n = capText.trim() === '' ? null : Number(capText);
    if (n !== null && (!Number.isFinite(n) || n <= 0)) {
      setCapText(term.overloadCap === null ? '' : String(term.overloadCap));
      return;
    }
    if (n !== term.overloadCap) p.onOverload(term.id, term.overloadApproved, n);
  }

  return (
    <section
      className={`term-card ${over && droppable ? 'term-over' : ''} ${term.kind === 'special' ? 'term-special' : ''} ${load?.warn ? 'term-warn' : ''}`}
      aria-label={term.label}
      data-term-id={term.id}
      data-tour="term"
      onDragOver={(e) => {
        if (!droppable && !e.dataTransfer.types.includes('text/plain')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (!over) setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        p.onDropModule(term.id, e.dataTransfer.getData('text/plain'));
      }}
    >
      <header className="term-head">
        <div className="term-name">
          {renaming ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                p.onRename(term.id, label);
                setRenaming(false);
              }}
              className="rename"
            >
              <input aria-label="Term name" autoFocus value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setRenaming(false)} />
              <button className="btn btn-primary btn-sm" type="submit">Save</button>
            </form>
          ) : (
            <h3>{term.label}</h3>
          )}
          <span className="pill">{term.slot ?? 'Special term'}</span>
          {term.mode !== 'normal' && <span className="pill pill-warn">{term.mode === 'exchange' ? 'Exchange semester' : 'Internship semester'}</span>}
        </div>
        <div className="term-tools">
          <button className="btn btn-sm" aria-label={`Rename ${term.label}`} title="Rename this semester" onClick={() => setRenaming((r) => !r)} disabled={p.busy}>Rename</button>
          <button className="btn btn-sm" aria-label={`Add a special term after ${term.label}`} title="Add a special term after this semester" onClick={() => p.onAddSpecial(term.id)} disabled={p.busy}>＋ Special term</button>
          <button className="btn btn-sm" aria-label={`Delete ${term.label}`} title="Delete this semester" onClick={() => p.onRemoveTerm(term)} disabled={p.busy}>Delete</button>
        </div>
      </header>

      {load && (
        <div className="load">
          <div className="load-line">
            <b className={load.warn ? 'text-bad' : ''}>{loadText(load)}</b>
            <span className="hint">{load.completedAU} completed · {load.plannedAU} planned</span>
          </div>
          {load.effectiveCap !== null && (
            <div className="progress" aria-hidden="true">
              <div className={`progress-fill ${load.warn ? 'bad' : ''}`} style={{ width: `${pct}%` }} />
            </div>
          )}
          <div className="overload">
            <label className="check">
              <input type="checkbox" checked={term.overloadApproved} disabled={p.busy} onChange={(e) => p.onOverload(term.id, e.target.checked, term.overloadCap)} />
              Overload approved
            </label>
            {term.overloadApproved && (
              <label className="cap">
                <span>Approved cap (AU)</span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={capText}
                  placeholder="not set"
                  disabled={p.busy}
                  onChange={(e) => setCapText(e.target.value)}
                  onBlur={commitCap}
                  onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget.blur())}
                />
              </label>
            )}
          </div>
        </div>
      )}

      {termLevel.map((r, i) => (
        <div key={i} className="alert alert-warn small" role="status">{r.message}{r.fixHint ? ` ${r.fixHint}` : ''}</div>
      ))}

      <label className="mode-row">
        <span>Semester type</span>
        <select aria-label={`Semester type for ${term.label}`} value={term.mode} disabled={p.busy} onChange={(e) => p.onSetMode(term.id, e.target.value as TermMode)}>
          <option value="normal">Normal</option>
          {(p.internshipName !== null || term.mode === 'internship') && <option value="internship">Internship (holds only {p.internshipName ?? 'the internship'})</option>}
          <option value="exchange">Exchange</option>
        </select>
      </label>

      {(term.mode === 'exchange' || p.exchange.length > 0) && (
        <div className="exchange-box" aria-label={`Exchange modules in ${term.label}`}>
          <div className="exchange-head"><b>Exchange modules</b> <span className="hint">pass/fail, never in CGPA</span></div>
          {p.exchange.length === 0 && <p className="hint">None yet.</p>}
          <ul className="mods">
            {p.exchange.map((x) => (
              <li key={x.id} className={`mod mod-planned ${x.status === 'approved' ? '' : 'mod-warn'}`}>
                <div className="mod-main">
                  <div className="mod-top"><b className="mod-code">{x.hostCode}</b><span className="mod-title">{x.hostTitle}</span></div>
                  <div className="mod-meta">
                    <span className="pill">{x.hostAU} AU</span>
                    <span className="pill">{targetLabel(x)}</span>
                    {x.status !== 'approved' && <span className="tag-warn">{x.status === 'pending' ? 'not counted until approved' : 'rejected: not counted'}</span>}
                  </div>
                </div>
                <div className="mod-actions">
                  <select aria-label={`Status of ${x.hostCode}`} className="grade-select" value={x.status} disabled={p.busy} onChange={(e) => p.onExchangeChange(x, { status: e.target.value as ExchangeStatus })}>
                    <option value="approved">Approved</option>
                    <option value="pending">Pending</option>
                    <option value="rejected">Rejected</option>
                  </select>
                  <select aria-label={`Result of ${x.hostCode}`} className="grade-select" value={x.grade ?? ''} disabled={p.busy} onChange={(e) => p.onExchangeChange(x, { grade: e.target.value as '' | 'Pass' | 'Fail' })}>
                    <option value="">Result?</option>
                    <option value="Pass">Pass</option>
                    <option value="Fail">Fail</option>
                  </select>
                  <button className="icon-btn" aria-label={`Edit ${x.hostCode}`} title="Edit" onClick={() => p.onEditExchange(x)} disabled={p.busy}>✎</button>
                  <button className="icon-btn" aria-label={`Remove ${x.hostCode}`} title="Remove" onClick={() => p.onRemoveExchange(x)} disabled={p.busy}>✕</button>
                </div>
              </li>
            ))}
          </ul>
          <button className="btn btn-sm" onClick={() => p.onAddExchange(term.id)} disabled={p.busy}>＋ Add exchange module</button>
        </div>
      )}

      <div className="term-add-top">
        <button className="btn btn-sm btn-primary" onClick={() => p.onAdd(term.id)} disabled={p.busy}>＋ Add module</button>
      </div>

      <ul className="mods" aria-label={`Modules in ${term.label}`}>
        {term.modules.length === 0 && <li className="mods-empty hint">{droppable ? 'Drop here' : 'No modules yet.'}</li>}
        {term.modules.map((m) => (
          <ModuleRow
            key={m.id}
            term={term}
            m={m}
            flagged={flaggedByModule.get(m.id)}
            def={m.code ? p.catalogue.get(m.code.toUpperCase()) : undefined}
            busy={p.busy}
            dragging={p.dragging}
            onDragModule={p.onDragModule}
            allTerms={p.allTerms}
            readiness={p.readiness[m.id]}
            onShowPrereq={() => p.onShowPrereq(m.id, m.code)}
            onMove={(toId) => p.onMove(m.id, toId)}
            onEdit={() => p.onEdit(term, m)}
            onRemove={() => p.onRemoveModule(term, m)}
            onExpectedGrade={(g) => p.onExpectedGrade(m.id, g)}
          />
        ))}
      </ul>

      {pace && pace.text && <div className={`pace ${pace.kind === 'ok' ? 'alert alert-ok small' : pace.kind === 'bad' ? 'alert alert-bad small' : 'hint'}`}>{pace.text}</div>}

      <footer className="term-foot">
        <button className="btn btn-sm" onClick={() => p.onAdd(term.id)} disabled={p.busy}>＋ Add module</button>
      </footer>
    </section>
  );
}
