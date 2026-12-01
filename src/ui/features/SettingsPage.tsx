import { useEffect, useState } from 'react';
import type { PartAUMismatch } from '../../domain/audit';
import { LETTER_GRADES, MODULE_TYPES, type HonoursBand, type ModuleType } from '../../domain/model';
import { ruleParams } from '../../domain/requirements';
import { programme, services } from '../services';
import { useAppData } from '../AppData';

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A number that may be left blank (null). Returns undefined when the text is not a usable number. */
function parseOptional(text: string, min: number): number | null | undefined {
  if (text.trim() === '') return null;
  const n = Number(text);
  return Number.isFinite(n) && n >= min ? n : undefined;
}

function NumberField(props: {
  label: string;
  help?: string;
  value: number | null;
  allowBlank: boolean;
  min: number;
  /** Step of the number input (default: 0.5 when the minimum is 0, otherwise 1). */
  step?: number;
  defaultValue: number | null;
  onSave(value: number | null): Promise<void>;
}) {
  const [text, setText] = useState(props.value === null ? '' : String(props.value));
  const [status, setStatus] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);
  useEffect(() => setText(props.value === null ? '' : String(props.value)), [props.value]);

  async function save() {
    const n = parseOptional(text, props.min);
    if (n === undefined || (n === null && !props.allowBlank)) {
      setStatus({ kind: 'bad', text: props.allowBlank ? `Enter a number of at least ${props.min}, or leave it blank.` : `Enter a number of at least ${props.min}.` });
      return;
    }
    if (n === props.value) {
      setStatus(null);
      return;
    }
    try {
      await props.onSave(n);
      setStatus({ kind: 'ok', text: 'Saved' });
    } catch (e) {
      setStatus({ kind: 'bad', text: msg(e) });
    }
  }

  return (
    <div className="setting">
      <label className="field">
        <span>{props.label}</span>
        <input
          type="number"
          min={props.min}
          step={props.step ?? (props.min === 0 ? 0.5 : 1)}
          value={text}
          placeholder={props.allowBlank ? 'not set' : ''}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </label>
      <div className="hint">
        {props.help}
        {props.defaultValue !== props.value && <> Default: {props.defaultValue === null ? 'not set' : props.defaultValue}.</>}
        {status && <span className={status.kind === 'ok' ? 'text-ok' : 'text-bad'}> {status.text}</span>}
      </div>
    </div>
  );
}

/** Add and remove entries of the code-to-category table. Saved as a whole table. */
function TypeOverrides({ table, onSave }: { table: Record<string, ModuleType>; onSave(next: Record<string, ModuleType>): Promise<void> }) {
  const [code, setCode] = useState('');
  const [type, setType] = useState<ModuleType>('Core');
  const [error, setError] = useState<string | null>(null);

  async function apply(next: Record<string, ModuleType>) {
    try {
      await onSave(next);
      setError(null);
    } catch (e) {
      setError(msg(e));
    }
  }

  async function add() {
    const c = code.trim().toUpperCase();
    if (!/^[A-Z]{2,3}\d{3,4}[A-Z]?$/.test(c)) {
      setError('Enter a module code such as SC1003.');
      return;
    }
    await apply({ ...table, [c]: type });
    setCode('');
  }

  const entries = Object.entries(table);
  return (
    <>
      <ul className="plain override-list">
        {entries.length === 0 && <li className="hint">None.</li>}
        {entries.map(([c, t]) => (
          <li key={c}>
            <b>{c}</b>: {t}{' '}
            <button className="link-btn" aria-label={`Remove the override for ${c}`} onClick={() => void apply(Object.fromEntries(entries.filter(([k]) => k !== c)))}>Remove</button>
          </li>
        ))}
      </ul>
      <div className="row" style={{ marginTop: 10 }}>
        <input aria-label="Module code" placeholder="Code, e.g. SC1003" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void add()} style={{ width: 170 }} />
        <select aria-label="Category" value={type} onChange={(e) => setType(e.target.value as ModuleType)}>
          {MODULE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <button className="btn btn-sm" onClick={() => void add()}>Add or change</button>
      </div>
      {error && <div className="alert alert-bad small" style={{ marginTop: 8 }}>{error}</div>}
    </>
  );
}

/** Edit the honours bands (highest first) as a whole list: label and minimum CGPA per row. */
function HonoursBands({ bands, onSave }: { bands: HonoursBand[]; onSave(next: HonoursBand[]): Promise<void> }) {
  const [rows, setRows] = useState<{ label: string; min: string }[]>(bands.map((b) => ({ label: b.label, min: String(b.minCGPA) })));
  const [status, setStatus] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);
  useEffect(() => setRows(bands.map((b) => ({ label: b.label, min: String(b.minCGPA) }))), [bands]);

  async function save() {
    const parsed: HonoursBand[] = [];
    for (const r of rows) {
      const min = Number(r.min);
      if (!r.label.trim() || r.min.trim() === '' || !Number.isFinite(min) || min < 0 || min > 5) {
        setStatus({ kind: 'bad', text: 'Each class needs a name and a minimum CGPA between 0 and 5.' });
        return;
      }
      parsed.push({ label: r.label.trim(), minCGPA: min });
    }
    parsed.sort((a, b) => b.minCGPA - a.minCGPA);
    try {
      await onSave(parsed);
      setStatus({ kind: 'ok', text: 'Saved' });
    } catch (e) {
      setStatus({ kind: 'bad', text: msg(e) });
    }
  }

  return (
    <>
      {rows.length === 0 && <p className="hint">No classes. Add the classes your school uses, highest first.</p>}
      {rows.map((r, i) => (
        <div className="band-row" key={i}>
          <input type="text" aria-label={`Class ${i + 1} name`} value={r.label} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
          <label className="cap"><span>Minimum CGPA</span><input type="number" min={0} max={5} step={0.01} aria-label={`Class ${i + 1} minimum CGPA`} value={r.min} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, min: e.target.value } : x)))} /></label>
          <button className="link-btn" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      <div className="row">
        <button className="btn btn-sm" onClick={() => setRows([...rows, { label: '', min: '' }])}>＋ Add a class</button>
        <button className="btn btn-sm btn-primary" onClick={() => void save()}>Save classes</button>
        {status && <span className={status.kind === 'ok' ? 'text-ok' : 'text-bad'}>{status.text}</span>}
      </div>
    </>
  );
}

/** Every threshold the rules use. Sections arrive with the features that use them. */
export function SettingsPage() {
  const { settings, refresh, plan } = useAppData();
  const s = settings.effective;
  const d = programme.defaults;
  // parts of the multi-part module in the plan whose AU no longer match the setting
  const [partsOff, setPartsOff] = useState<PartAUMismatch[]>([]);
  const [alignError, setAlignError] = useState<string | null>(null);
  useEffect(() => {
    if (!plan) {
      setPartsOff([]);
      return;
    }
    let alive = true;
    services.planner.multiPartMismatches(plan.plan, s).then((r) => alive && setPartsOff(r)).catch(() => alive && setPartsOff([]));
    return () => {
      alive = false;
    };
  }, [plan, s]);
  // The numbers the rules use come from the programme's requirements; what you change here is saved as an edit laid over them.
  const rp = ruleParams(programme, s);
  const dp = ruleParams(programme, {});
  const saveReq = (id: string, patch: Record<string, unknown>) => save({ requirementOverrides: { [id]: patch } });

  async function save(patch: Parameters<typeof services.settings.update>[0]) {
    await services.settings.update(patch);
    await refresh();
  }

  async function alignParts() {
    if (!plan) return;
    setAlignError(null);
    try {
      await services.planner.alignMultiPartAU(plan);
      await refresh();
    } catch (e) {
      setAlignError(msg(e));
    }
  }

  return (
    <>
      <section className="card">
        <h2>Semester load</h2>
        <p className="hint">Going above a limit is a warning in the planner, never a block.</p>
        <div className="settings-grid">
          <NumberField
            label="AU limit per semester"
            help="Applies to Year 1 to Year 4 semesters. A semester can have its own approved cap (set in the planner)."
            value={s.auCapPerTerm}
            allowBlank={false}
            min={1}
            defaultValue={d.auCapPerTerm}
            onSave={(n) => save({ auCapPerTerm: n as number })}
          />
          <NumberField
            label="AU limit per Special Term"
            help="No limit by default (there is no set figure). Enter one only if you want load warnings for special terms."
            value={s.auCapPerSpecialTerm}
            allowBlank
            min={1}
            defaultValue={d.auCapPerSpecialTerm}
            onSave={(n) => save({ auCapPerSpecialTerm: n })}
          />
        </div>
      </section>
      <section className="card">
        <h2>FGO limits</h2>
        <p className="hint">Modules of the listed categories draw from each allowance.</p>
        <div className="settings-grid">
          {s.fgo.allowances.map((a, i) => (
            <NumberField
              key={a.id}
              label={`${a.label}: AU limit`}
              help={`Applies to: ${a.types.join(', ')}.`}
              value={a.capAU}
              allowBlank={false}
              min={0}
              defaultValue={d.fgo.allowances[i]?.capAU ?? null}
              onSave={(n) => save({ fgo: { allowances: s.fgo.allowances.map((x) => (x.id === a.id ? { ...x, capAU: n as number } : x)) } })}
            />
          ))}
        </div>
      </section>
      <section className="card">
        <h2>Honours</h2>
        <p className="hint">Classes by minimum CGPA, highest first. These are the bands you confirmed; change them if your school's differ.</p>
        <HonoursBands bands={rp.honours.bands} onSave={(next) => saveReq(rp.requirements.find((r) => r.template === 'honoursBand')?.id ?? 'honours-bands', { bands: next })} />
        {rp.honours.distinction && dp.honours.distinction && (
          <div className="settings-grid" style={{ marginTop: 14 }}>
            <NumberField
              label="Highest Distinction: minimum CGPA"
              value={rp.honours.distinction.minCGPA}
              allowBlank={false}
              min={0}
              step={0.01}
              defaultValue={dp.honours.distinction.minCGPA}
              onSave={(n) => saveReq(rp.requirements.find((r) => r.template === 'distinction')?.id ?? 'distinction', { minCGPA: n as number })}
            />
            <div className="setting">
              <label className="field">
                <span>Highest Distinction: minimum FYP grade</span>
                <select
                  aria-label="Minimum FYP grade"
                  value={rp.honours.distinction.minGrade}
                  onChange={(e) => { const chosen = e.target.value; void saveReq(rp.requirements.find((r) => r.template === 'distinction')?.id ?? 'distinction', { minGrade: chosen }); }}
                >
                  {LETTER_GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
              </label>
              <div className="hint">The FYP grade is the AU-weighted average of its parts.</div>
            </div>
          </div>
        )}
      </section>
      <section className="card">
        <h2>Exchange eligibility</h2>
        <p className="hint">
          Left blank on purpose: enter your school's figures and the planner will check each exchange semester against them, using what you have before it. Nothing is
          assumed, and a blank field is not checked.
        </p>
        <div className="settings-grid">
          <NumberField
            label="Minimum CGPA"
            value={s.exchange.minCGPA}
            allowBlank
            min={0}
            step={0.01}
            defaultValue={d.exchange.minCGPA}
            onSave={(n) => save({ exchange: { minCGPA: n } })}
          />
          <NumberField
            label="Minimum year of study"
            help="The year of the exchange semester (1 to 4)."
            value={s.exchange.minYearOfStudy}
            allowBlank
            min={1}
            step={1}
            defaultValue={d.exchange.minYearOfStudy}
            onSave={(n) => save({ exchange: { minYearOfStudy: n } })}
          />
          <NumberField
            label="Minimum AU completed"
            help="AU earned before the exchange semester."
            value={s.exchange.minAUCompleted}
            allowBlank
            min={0}
            step={1}
            defaultValue={d.exchange.minAUCompleted}
            onSave={(n) => save({ exchange: { minAUCompleted: n } })}
          />
        </div>
      </section>
      {rp.award && dp.award && rp.awardInstanceId && (
        <section className="card">
          <h2>Specialisation rules</h2>
          <p className="hint">Used by the Audit page.</p>
          <div className="settings-grid">
            <NumberField label="Courses needed per specialisation" value={rp.award.minCourses} allowBlank={false} min={1} step={1} defaultValue={dp.award.minCourses} onSave={(n) => saveReq(rp.awardInstanceId as string, { minCourses: n as number })} />
            <NumberField label="AU needed per specialisation" value={rp.award.minAU} allowBlank={false} min={1} step={1} defaultValue={dp.award.minAU} onSave={(n) => saveReq(rp.awardInstanceId as string, { minAU: n as number })} />
            <NumberField label="Most specialisations awarded" value={rp.award.maxAwards} allowBlank={false} min={1} step={1} defaultValue={dp.award.maxAwards} onSave={(n) => saveReq(rp.awardInstanceId as string, { maxAwards: n as number })} />
            <NumberField label="Most pass/fail exchange MPEs per specialisation" value={rp.award.maxPassFailPerList ?? 0} allowBlank={false} min={0} step={1} defaultValue={dp.award.maxPassFailPerList ?? 0} onSave={(n) => saveReq(rp.awardInstanceId as string, { maxPassFailPerList: n as number })} />
            <NumberField label="Most generic MPEs in total" value={rp.award.maxGenericTotal ?? 0} allowBlank={false} min={0} step={1} defaultValue={dp.award.maxGenericTotal ?? 0} onSave={(n) => saveReq(rp.awardInstanceId as string, { maxGenericTotal: n as number })} />
            <NumberField label="Most generic MPEs per specialisation" value={rp.award.maxGenericPerList ?? 0} allowBlank={false} min={0} step={1} defaultValue={dp.award.maxGenericPerList ?? 0} onSave={(n) => saveReq(rp.awardInstanceId as string, { maxGenericPerList: n as number })} />
          </div>
        </section>
      )}
      {(rp.slotRule || rp.csl) && (
        <section className="card">
          <h2>Course requirements</h2>
          <p className="hint">These come from your programme. Change them only if your school's figures differ.</p>
          <div className="settings-grid">
            {rp.slotRule && dp.slotRule && (
              <NumberField label="MPE courses needed" value={rp.slotRule.count} allowBlank={false} min={1} step={1} defaultValue={dp.slotRule.count} onSave={(n) => saveReq(rp.slotRule?.countInstanceId as string, { n: n as number })} />
            )}
            {rp.slotRule?.levels[0] && dp.slotRule?.levels[0] && (
              <NumberField
                label={`Of those, at least this many ${rp.slotRule.levels[0].pattern.replace(/(\d)\*/, '$1xxx')}`}
                value={rp.slotRule.levels[0].n}
                allowBlank={false}
                min={0}
                step={1}
                defaultValue={dp.slotRule.levels[0].n}
                onSave={(n) => saveReq(rp.slotRule?.levels[0]?.instanceId as string, { n: n as number })}
              />
            )}
            {rp.csl && (
              <div className="setting">
                <label className="field">
                  <span>{rp.csl.name ?? 'CSL'} AU counted in</span>
                  <select aria-label={`${rp.csl.name ?? 'CSL'} AU counted in`} value={rp.csl.countedInPart} onChange={(e) => { const part = Number(e.target.value); void saveReq(rp.csl?.instanceId as string, { countedInPart: part }); }}>
                    {Array.from({ length: rp.csl.partCount }, (_, i) => i + 1).map((n) => <option key={n} value={n}>Part {n}</option>)}
                  </select>
                </label>
                <div className="hint">Which part of {rp.csl.name ?? 'CSL'} carries its {rp.csl.totalAU} AU. The other parts are 0 AU. Modules already in your plan are checked against this, and the recommended schedule uses it when it adds CSL.</div>
                {partsOff.length > 0 && (
                  <div className="alert alert-warn small" role="status" style={{ marginTop: 8 }}>
                    Your plan has {partsOff.length === 1 ? 'a part' : 'parts'} with different AU: {partsOff.map((w) => `part ${w.part} is ${w.have} AU, it should be ${w.want}`).join('; ')}.{' '}
                    <button className="btn btn-sm" onClick={() => void alignParts()}>Update my plan</button>
                    <span className="hint"> Parts you have already completed are left as they are.</span>
                  </div>
                )}
                {alignError && <div className="alert alert-bad small" role="alert">{alignError}</div>}
              </div>
            )}
          </div>
        </section>
      )}
      <section className="card">
        <h2>Module types you treat differently</h2>
        <p className="hint">
          Modules listed here are given this category when you add or import them, whatever the sheet says. The sheet's own totals are not changed.
        </p>
        <TypeOverrides table={s.typeOverrides} onSave={(next) => save({ typeOverrides: next })} />
      </section>
    </>
  );
}
