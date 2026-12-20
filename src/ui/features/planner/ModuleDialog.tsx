import { useMemo, useState } from 'react';
import { ALL_GRADES, MODULE_TYPES, type Grade, type GradingType, type ModuleDef, type ModuleStatus, type ModuleType, type PlanModule, type Term } from '../../../domain/model';
import { inputFromModule, validateModuleInput, type ModuleInput } from '../../../domain/plan/moduleInput';
import { OFFERING_CHOICES, OFFERING_CHOICE_LABELS, choiceOfOffering, offeringFromChoice, type OfferingChoice } from '../../../domain/plan/offering';
import type { PlaceholderKind, SlotFit } from '../../../domain/plan/slotFit';
import { searchModules } from '../../../app/services/PlannerService';
import { gradeOptionsFor } from '../../format';
import { Modal } from '../../components/Modal';

export type DialogTarget =
  | { mode: 'add'; termId: string }
  | { mode: 'edit'; termId: string; module: PlanModule };

export interface DialogResult {
  input: ModuleInput;
  /** Set when the module is typed in by hand (or an existing hand-typed entry is edited). */
  manual?: { offering: ReturnType<typeof offeringFromChoice>; prereq: string };
  /** Edit only: the term the module should end up in. */
  toTermId: string;
}

interface Props {
  target: DialogTarget;
  terms: Term[];
  catalogue: ModuleDef[];
  /** The student's code-to-type table, used when a catalogue module is picked. */
  typeOverrides: Readonly<Record<string, ModuleType>>;
  /** Hand-typed entry for the module being edited, if there is one. */
  manualDef: ModuleDef | null;
  /** Set when an empty place of the schedule (an MPE, a BDE, a CSL part) is being filled: what it takes, from the programme's data. */
  slot?: { kind: PlaceholderKind; fit(m: ModuleDef): SlotFit; suggestions: ModuleDef[] } | null;
  onSubmit(result: DialogResult): Promise<string | null>;
  onClose(): void;
}

const blank = (): ModuleInput => ({ code: '', title: '', au: 3, type: 'BDE', gradingType: 'letter', status: 'planned', grade: '', expectedGrade: '' });

/** Where a code is already planned, for the "already in your plan" hint. */
function whereIs(terms: Term[], code: string, ignoreId?: string): string | null {
  const c = code.trim().toUpperCase();
  if (!c) return null;
  for (const t of terms) if (t.modules.some((m) => m.id !== ignoreId && m.code.toUpperCase() === c)) return t.label;
  return null;
}

/** Add a module (from the catalogue, or typed in by hand) or edit one. */
export function ModuleDialog({ target, terms, catalogue, typeOverrides, manualDef, slot = null, onSubmit, onClose }: Props) {
  const editing = target.mode === 'edit' ? target.module : null;
  const slotMode = editing !== null && editing.code === '' && slot !== null;
  const [source, setSource] = useState<'catalogue' | 'manual'>(editing ? (manualDef ? 'manual' : 'catalogue') : 'catalogue');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState(editing !== null);
  const [form, setForm] = useState<ModuleInput>(editing ? inputFromModule(editing) : blank());
  const [offering, setOffering] = useState<OfferingChoice>(manualDef ? (choiceOfOffering(manualDef.offering) ?? 'unknown') : 'unknown');
  const [prereq, setPrereq] = useState(manualDef?.prereq.raw ?? '');
  const [toTermId, setToTermId] = useState(target.termId);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const results = useMemo(() => searchModules(catalogue, query, 8), [catalogue, query]);
  const fitOf = (m: ModuleDef): SlotFit | null => (slotMode && slot ? slot.fit(m) : null);
  const pickedDef = slotMode ? catalogue.find((m) => m.code.toUpperCase() === form.code.trim().toUpperCase()) : undefined;
  const pickedFit = pickedDef ? fitOf(pickedDef) : null;
  const typedManually = source === 'manual';
  const problems = validateModuleInput(form, { allowBlankCode: editing?.code === '' });
  const set = <K extends keyof ModuleInput>(key: K, value: ModuleInput[K]) => setForm((f) => ({ ...f, [key]: value }));
  const already = whereIs(terms, form.code, editing?.id);

  function pick(m: ModuleDef) {
    setForm((f) => ({
      ...f,
      code: m.code,
      title: m.title,
      au: m.au,
      type: typeOverrides[m.code.toUpperCase()] ?? m.type,
      // an empty place keeps its own grading (the multi-part community module is pass/fail)
      gradingType: slotMode ? f.gradingType : 'letter',
    }));
    setPicked(true);
    setQuery('');
  }

  async function submit() {
    setError(null);
    if (problems.length > 0) {
      setError(problems.join(' '));
      return;
    }
    setSaving(true);
    const result: DialogResult = { input: form, toTermId };
    if (typedManually) result.manual = { offering: offeringFromChoice(offering), prereq };
    const message = await onSubmit(result);
    setSaving(false);
    if (message) setError(message);
    else onClose();
  }

  const title = editing ? `Edit ${editing.code || editing.title || 'module'}` : 'Add a module';
  const showFields = editing !== null || picked || typedManually;
  const isCompleted = form.status === 'completed';
  const gradeOptions = gradeOptionsFor(form.gradingType);

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-quiet" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={saving || !showFields} onClick={() => void submit()}>
            {editing ? 'Save changes' : 'Add module'}
          </button>
        </>
      }
    >
      {!editing && (
        <div className="seg" role="group" aria-label="How to add">
          <button className="seg-btn" aria-pressed={source === 'catalogue'} onClick={() => setSource('catalogue')}>From the catalogue</button>
          <button className="seg-btn" aria-pressed={source === 'manual'} onClick={() => { setSource('manual'); setPicked(true); }}>Type it in</button>
        </div>
      )}

      {(!editing || slotMode) && source === 'catalogue' && (
        <div className="picker">
          {slotMode && <p className="hint">This is an empty {slot?.kind === 'mpe' ? 'MPE' : slot?.kind === 'bde' ? 'BDE' : 'CSL'} place in your schedule. Pick the module that fills it, or type its code below. A module that does not fit is flagged, never blocked.</p>}
          <label className="field">
            <span>Search by code or title</span>
            <input type="search" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. QA2002 or machine learning" />
          </label>
          {query.trim() !== '' && (
            <ul className="pick-list" aria-label="Search results">
              {results.length === 0 && <li className="hint pick-empty">No match. Use "Type it in" to add a module that is not in the catalogue.</li>}
              {results.map((m) => {
                const fit = fitOf(m);
                return (
                  <li key={m.code}>
                    <button className="pick-item" onClick={() => pick(m)}>
                      <b>{m.code}</b> <span>{m.title}</span> <span className="pill">{m.au} AU</span> <span className="pill">{m.type}</span>
                      {fit && !fit.fits && <span className="tag-warn" title={fit.reason}>does not fit</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {slotMode && query.trim() === '' && slot && slot.suggestions.length > 0 && (
            <>
              <p className="hint">Modules that fit this place and are not in your plan yet:</p>
              <ul className="pick-list" aria-label="Modules that fit">
                {slot.suggestions.map((m) => (
                  <li key={m.code}>
                    <button className="pick-item" onClick={() => pick(m)}>
                      <b>{m.code}</b> <span>{m.title}</span> <span className="pill">{m.au} AU</span> <span className="pill">{m.type}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {!picked && query.trim() === '' && !slotMode && <p className="hint">Search the catalogue and pick a module. You can then choose whether it is planned or already completed.</p>}
        </div>
      )}
      {pickedFit && !pickedFit.fits && <div className="alert alert-warn" role="status">{pickedDef?.code} may not fit this place: {pickedFit.reason} You can still use it; the audit shows what it does to your degree.</div>}

      {showFields && (
        <div className="form-grid">
          <label className="field">
            <span>Code</span>
            <input value={form.code} onChange={(e) => set('code', e.target.value)} readOnly={!typedManually && !editing && picked} placeholder="e.g. QA2002" />
          </label>
          <label className="field wide">
            <span>Title</span>
            <input value={form.title} onChange={(e) => set('title', e.target.value)} />
          </label>
          <label className="field">
            <span>AU</span>
            <input type="number" min={0} step={0.5} value={Number.isNaN(form.au) ? '' : form.au} onChange={(e) => set('au', e.target.value === '' ? Number.NaN : Number(e.target.value))} />
          </label>
          <label className="field">
            <span>Category</span>
            <select value={form.type} onChange={(e) => set('type', e.target.value as ModuleType)}>
              {MODULE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Grading type</span>
            <select
              value={form.gradingType}
              onChange={(e) => {
                const nextType = e.target.value as GradingType;
                const isAllowed = (g: Grade | '' | undefined) =>
                  !g || (nextType === 'pass-fail' ? g === 'Pass' || g === 'Fail' || g === 'LOA' || g === 'MC' || g === 'Exempted' : g !== 'Pass' && g !== 'Fail');
                setForm((f) => ({
                  ...f,
                  gradingType: nextType,
                  grade: isAllowed(f.grade) ? f.grade : '',
                  expectedGrade: isAllowed(f.expectedGrade) ? f.expectedGrade : '',
                }));
              }}
            >
              <option value="letter">Letter graded</option>
              <option value="pass-fail">Pass / fail</option>
            </select>
          </label>
          <label className="field">
            <span>Status</span>
            <select value={form.status} onChange={(e) => set('status', e.target.value as ModuleStatus)}>
              <option value="planned">Planned</option>
              <option value="completed">Completed</option>
            </select>
          </label>
          {isCompleted ? (
            <label className="field">
              <span>Grade</span>
              <select value={form.grade ?? ''} onChange={(e) => set('grade', e.target.value as Grade | '')}>
                <option value="">Choose…</option>
                {gradeOptions.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </label>
          ) : (
            <label className="field">
              <span>Expected grade (what-if)</span>
              <select value={form.expectedGrade ?? ''} onChange={(e) => set('expectedGrade', e.target.value as Grade | '')}>
                <option value="">None yet</option>
                {gradeOptions.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </label>
          )}
          {(editing || terms.length > 1) && (
            <label className="field wide">
              <span>Semester</span>
              <select value={toTermId} onChange={(e) => setToTermId(e.target.value)}>
                {terms.map((t) => <option key={t.id} value={t.id}>{t.label}{t.slot ? ` (${t.slot})` : ' (special term)'}</option>)}
              </select>
            </label>
          )}
          {typedManually && (
            <>
              <label className="field">
                <span>Offered in</span>
                <select value={offering} onChange={(e) => setOffering(e.target.value as OfferingChoice)}>
                  {OFFERING_CHOICES.map((c) => <option key={c} value={c}>{OFFERING_CHOICE_LABELS[c]}</option>)}
                </select>
              </label>
              <label className="field wide">
                <span>Prerequisites (as written, optional)</span>
                <input value={prereq} onChange={(e) => setPrereq(e.target.value)} placeholder="e.g. QA1003 AND (QA1004 OR QB1810)" />
              </label>
            </>
          )}
        </div>
      )}

      {showFields && typedManually && !editing && (
        <p className="hint" style={{ marginTop: 8 }}>Typed-in modules are also saved in your catalogue, so their offering and prerequisites can be checked.</p>
      )}
      {showFields && already && <div className="alert alert-warn small" style={{ marginTop: 10 }}>{form.code.toUpperCase()} is already in your plan ({already}).</div>}
      {showFields && problems.length > 0 && form.code !== '' && !error && <div className="alert alert-warn small" style={{ marginTop: 10 }}>{problems.join(' ')}</div>}
      {error && <div className="alert alert-bad" style={{ marginTop: 10 }} role="alert">{error}</div>}
    </Modal>
  );
}
