import { useEffect, useState } from 'react';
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
            help="Left blank on purpose: enter your school's figure to get load warnings for special terms."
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
        <ul className="plain">
          {Object.entries(s.typeOverrides).map(([code, type]) => (
            <li key={code}><b>{code}</b>: {type}</li>
          ))}
          {Object.keys(s.typeOverrides).length === 0 && <li className="hint">None.</li>}
        </ul>
      </section>
      <section className="card">
        <h2>Coming with later phases</h2>
        <p className="hint">Honours bands, exchange eligibility, MPE and specialisation rules get their settings when those features are built.</p>
      </section>
    </>
  );
}
