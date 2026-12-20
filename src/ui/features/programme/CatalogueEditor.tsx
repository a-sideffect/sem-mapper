import { Icon } from '../../components/Icon';
import { useMemo, useState } from 'react';
import { MODULE_TYPES, type ModuleDef, type ModuleType, type OfferingFlag } from '../../../domain/model';
import { levelOfCode } from '../../../domain/plan/moduleInput';
import { Modal } from '../../components/Modal';
import { activeProgramme } from '../../bootstrap';
import { editor, message, reloadAfterSetup } from '../../setup';

const FLAGS: OfferingFlag[] = ['yes', 'no', 'tbc', 'unknown'];
const SHOWN = 80;

const blank = (): ModuleDef => ({
  code: '',
  title: '',
  au: 3,
  type: 'MPE',
  bucketId: null,
  sheetType: null,
  level: null,
  offering: { s1: 'unknown', s2: 'unknown' },
  prereq: { raw: '' },
  mpeList: false,
  specialisations: [],
  source: 'manual',
});

/**
 * Edit the programme's module catalogue: change, add or remove modules, then save the whole catalogue as one new version.
 * Nothing is saved until "Save as a new version", and the earlier version can be restored from Settings → Programme.
 */
export function CatalogueEditor() {
  const active = activeProgramme();
  const [draft, setDraft] = useState<ModuleDef[]>(() => active.modules.map((m) => ({ ...m, offering: { ...m.offering }, prereq: { ...m.prereq } })));
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<{ index: number | null; m: ModuleDef } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const baselineJson = useMemo(() => JSON.stringify(active.modules), [active.modules]);
  const changed = useMemo(() => JSON.stringify(draft) !== baselineJson, [draft, baselineJson]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return draft.map((m, index) => ({ m, index })).filter(({ m }) => !q || m.code.toLowerCase().includes(q) || m.title.toLowerCase().includes(q));
  }, [draft, query]);

  function apply() {
    if (!editing) return;
    const code = editing.m.code.trim().toUpperCase();
    if (code === '') return setFormError('A module needs a code.');
    if (!Number.isFinite(editing.m.au) || editing.m.au < 0) return setFormError('The AU must be a number, 0 or more.');
    if (draft.some((x, i) => i !== editing.index && x.code === code)) return setFormError(`${code} is already in the catalogue.`);
    const next: ModuleDef = { ...editing.m, code, title: editing.m.title.trim(), level: levelOfCode(code), prereq: { raw: editing.m.prereq.raw.trim().replace(/\s+/g, ' ') } };
    setDraft((d) => (editing.index === null ? [...d, next] : d.map((x, i) => (i === editing.index ? next : x))));
    setEditing(null);
    setFormError(null);
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await editor.saveEdit(active.record.id, { modules: draft });
      reloadAfterSetup(null);
    } catch (e) {
      setError(message(e));
      setSaving(false);
    }
  }

  const set = (patch: Partial<ModuleDef>) => setEditing((e) => (e ? { ...e, m: { ...e.m, ...patch } } : e));

  return (
    <section className="card">
      <h2>Edit the catalogue</h2>
      <p className="hint">
        Change a module's title, AU, type, offering or prerequisite text, add one that is missing, or remove one. Modules already in your plan stay in your plan. Everything is saved together as a new version.
      </p>
      {error && <div className="alert alert-bad" role="alert">{error}</div>}
      <div className="row" style={{ marginTop: 10 }}>
        <input type="search" placeholder="Search code or title" aria-label="Search the catalogue to edit" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button className="btn btn-sm" onClick={() => { setFormError(null); setEditing({ index: null, m: blank() }); }}><Icon name="plus" size={16} />Add a module</button>
        <span className="hint">{shown.length} of {draft.length} modules{shown.length > SHOWN ? `, showing ${SHOWN}` : ''}</span>
      </div>
      <div className="table-wrap">
        <table className="compact">
          <thead><tr><th>Module</th><th className="num">AU</th><th /></tr></thead>
          <tbody>
            {shown.slice(0, SHOWN).map(({ m, index }) => (
              <tr key={m.code + index}>
                <td><span className="code">{m.code}</span> <span className="pill">{m.type}</span><div>{m.title}</div></td>
                <td className="num">{m.au}</td>
                <td className="nowrap">
                  <button className="btn btn-sm" onClick={() => { setFormError(null); setEditing({ index, m: { ...m, offering: { ...m.offering }, prereq: { ...m.prereq } } }); }} aria-label={`Edit ${m.code}`}>Edit</button>{' '}
                  <button className="btn btn-sm btn-danger" onClick={() => { if (window.confirm(`Remove ${m.code} from the catalogue? (It comes back if you restore the earlier version.)`)) setDraft((d) => d.filter((_, i) => i !== index)); }} aria-label={`Remove ${m.code}`}>Remove</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn btn-primary" disabled={!changed || saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save as a new version'}</button>
        {changed && <button className="btn" onClick={() => setDraft(active.modules.map((m) => ({ ...m })))}>Discard changes</button>}
        {changed && <span className="hint">Unsaved changes.</span>}
      </div>

      {editing && (
        <Modal
          title={editing.index === null ? 'Add a module' : `Edit ${editing.m.code}`}
          onClose={() => setEditing(null)}
          footer={<><button className="btn btn-quiet" onClick={() => setEditing(null)}>Cancel</button><button className="btn btn-primary" onClick={apply}>Apply</button></>}
        >
          {formError && <div className="alert alert-bad" role="alert">{formError}</div>}
          <label className="dlg-field">Code<input value={editing.m.code} onChange={(e) => set({ code: e.target.value })} /></label>
          <label className="dlg-field">Title<input value={editing.m.title} onChange={(e) => set({ title: e.target.value })} /></label>
          <label className="dlg-field">AU<input type="number" min={0} value={Number.isFinite(editing.m.au) ? editing.m.au : ''} onChange={(e) => set({ au: e.target.value === '' ? NaN : Number(e.target.value) })} /></label>
          <label className="dlg-field">Type
            <select value={editing.m.type} onChange={(e) => set({ type: e.target.value as ModuleType })}>{MODULE_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
          </label>
          <label className="dlg-field">Offered in semester 1
            <select value={editing.m.offering.s1} onChange={(e) => set({ offering: { ...editing.m.offering, s1: e.target.value as OfferingFlag } })}>{FLAGS.map((f) => <option key={f}>{f}</option>)}</select>
          </label>
          <label className="dlg-field">Offered in semester 2
            <select value={editing.m.offering.s2} onChange={(e) => set({ offering: { ...editing.m.offering, s2: e.target.value as OfferingFlag } })}>{FLAGS.map((f) => <option key={f}>{f}</option>)}</select>
          </label>
          <label className="dlg-field">Prerequisite (as written; blank for none)
            <textarea value={editing.m.prereq.raw} onChange={(e) => set({ prereq: { raw: e.target.value } })} />
          </label>
          <label className="check"><input type="checkbox" checked={editing.m.mpeList} onChange={(e) => set({ mpeList: e.target.checked })} /> On the MPE list</label>
        </Modal>
      )}
    </section>
  );
}
