import { useEffect, useState } from 'react';
import { MODULE_TYPES, type ModuleType } from '../../domain/model';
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
          step={props.min === 0 ? 0.5 : 1}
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

/** Every threshold the rules use. Sections arrive with the features that use them. */
export function SettingsPage() {
  const { settings, refresh } = useAppData();
  const s = settings.effective;
  const d = programme.defaults;

  async function save(patch: Parameters<typeof services.settings.update>[0]) {
    await services.settings.update(patch);
    await refresh();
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
        <h2>Module types you treat differently</h2>
        <p className="hint">
          Modules listed here are given this category when you add or import them, whatever the sheet says. The sheet's own totals are not changed.
        </p>
        <TypeOverrides table={s.typeOverrides} onSave={(next) => save({ typeOverrides: next })} />
      </section>
      <section className="card">
        <h2>Coming with later phases</h2>
        <p className="hint">Honours bands, exchange eligibility, MPE and specialisation rules get their settings when those features are built.</p>
      </section>
    </>
  );
}
