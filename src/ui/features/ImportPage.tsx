import { useCallback, useEffect, useMemo, useState } from 'react';
import { REGULAR_SLOTS, totalAU } from '../../domain/model';
import { MigrationError, type MigrationResult, type TermMapping } from '../../app/import/gpaMapperMigration';
import type { SlotChoice } from '../../app/import/slotSuggestion';
import type { LoadedPlan } from '../../app/services/PlanService';
import { programme, services } from '../services';

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const slotLabel = (s: string) => `${s} · Year ${s[1]} Semester ${s[3]}`;

function ReviewTag({ children }: { children: string }) {
  return <span className="tag-warn">⚠ {children}</span>;
}

function SavedPlan({ saved }: { saved: LoadedPlan | null }) {
  if (!saved) return <p className="hint">No plan saved yet.</p>;
  const assumed = saved.plan.terms.flatMap((t) => t.modules.filter((m) => m.typeAssumed).map((m) => ({ t, m })));
  return (
    <>
      <p className="hint">
        “{saved.plan.name}” · revision {saved.revision} · saved {new Date(saved.updatedAt).toLocaleString()} ·{' '}
        {saved.plan.terms.length} terms
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Term</th>
              <th>Slot</th>
              <th className="num">Modules</th>
              <th className="num">Planned</th>
              <th className="num">AU</th>
            </tr>
          </thead>
          <tbody>
            {saved.plan.terms.map((t) => (
              <tr key={t.id}>
                <td>{t.label}</td>
                <td>{t.slot ?? 'Special term'}</td>
                <td className="num">{t.modules.length}</td>
                <td className="num">{t.modules.filter((m) => m.status === 'planned').length}</td>
                <td className="num">{totalAU(t.modules)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {assumed.length > 0 && (
        <div className="alert alert-warn" style={{ marginTop: 10 }}>
          {assumed.length} module{assumed.length === 1 ? '' : 's'} with an assumed type (General):
          <ul className="plain">
            {assumed.map(({ t, m }) => (
              <li key={m.id}>
                {m.code || m.title || 'Unnamed module'} in {t.label} <ReviewTag>type assumed</ReviewTag>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function initialChoices(mappings: TermMapping[]): Record<string, SlotChoice> {
  return Object.fromEntries(mappings.map((m) => [m.termId, m.slot ?? 'special']));
}

export function ImportPage() {
  const [saved, setSaved] = useState<LoadedPlan | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [suggested, setSuggested] = useState<TermMapping[]>([]);
  const [choices, setChoices] = useState<Record<string, SlotChoice>>({});
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setSaved(await services.plans.load());
      setError(null);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // The preview is recomputed from the student's choices every time. It is cheap and pure.
  const preview: MigrationResult | null = useMemo(() => {
    if (text === null) return null;
    try {
      return services.imports.previewGpaMapperImport(text, { programmeId: programme.id, slotAssignments: choices });
    } catch {
      return null;
    }
  }, [text, choices]);

  const duplicates = useMemo(() => {
    const seen = new Map<string, string[]>();
    for (const m of suggested) {
      const c = choices[m.termId];
      if (c && c !== 'special') seen.set(c, [...(seen.get(c) ?? []), m.label]);
    }
    return [...seen.entries()].filter(([, labels]) => labels.length > 1);
  }, [suggested, choices]);

  function clearPreview() {
    setText(null);
    setSuggested([]);
    setChoices({});
  }

  async function onFile(file: File | undefined) {
    setNotice(null);
    clearPreview();
    if (!file) return;
    setFileName(file.name);
    try {
      const content = await file.text();
      const first = services.imports.previewGpaMapperImport(content, { programmeId: programme.id });
      setSuggested(first.termMappings);
      setChoices(initialChoices(first.termMappings));
      setText(content);
      setError(null);
    } catch (e) {
      setError(e instanceof MigrationError ? e.message : `Could not read that file: ${messageOf(e)}`);
    }
  }

  async function onSave() {
    if (!preview || duplicates.length > 0) return;
    if (saved && !window.confirm('Replace your saved plan with this import? The old version is kept as a backup.')) return;
    try {
      await services.imports.commitGpaMapperImport(preview, saved ? saved.revision : null);
      setNotice(`Saved ${preview.stats.modules} modules in ${preview.stats.terms} terms.`);
      clearPreview();
      await reload();
    } catch (e) {
      setError(messageOf(e));
      await reload();
    }
  }

  const assumedInPreview = preview
    ? preview.plan.terms.flatMap((t) => t.modules.filter((m) => m.typeAssumed).map((m) => ({ t, m })))
    : [];
  const otherWarnings = preview ? preview.warnings.filter((w) => !w.code.startsWith('term-slot') && w.code !== 'term-made-special') : [];

  return (
    <>
      <section className="card">
        <h2>Saved plan</h2>
        {!loaded ? <p className="hint">Loading…</p> : <SavedPlan saved={saved} />}
        {notice && <div className="alert alert-ok" style={{ marginTop: 10 }}>{notice}</div>}
      </section>

      <section className="card">
        <h2>Import from gpa mapper</h2>
        <p className="hint">
          Choose the JSON file exported by the old gpa mapper app (⬇ Export). Check where each semester goes, then save. Nothing is
          written until you press save.
        </p>
        <div className="row" style={{ marginTop: 10 }}>
          <label className="btn btn-primary file-label">
            Choose JSON file
            <input type="file" accept="application/json,.json" onChange={(e) => void onFile(e.target.files?.[0])} />
          </label>
          {fileName && <span className="hint">{fileName}</span>}
        </div>
        {error && <div className="alert alert-bad" style={{ marginTop: 10 }}>{error}</div>}

        {preview && (
          <div style={{ marginTop: 12 }}>
            <div className="alert alert-info">
              {preview.stats.terms} terms · {preview.stats.modules} modules ({preview.stats.planned} planned) ·{' '}
              {preview.stats.skipped} skipped
              {preview.settingsOverrides.theme ? ` · theme: ${preview.settingsOverrides.theme}` : ''}
            </div>

            <h3 style={{ fontSize: 14, margin: '14px 0 4px' }}>Where does each semester go?</h3>
            <p className="hint">
              Suggestions come from the semester names (for example “Year 2 Semester 1”, “AY24/25 Sem 2”, “Sem 1”) and from the order of the
              other semesters in the file. Change any of them.
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Old semester</th>
                    <th>Place it in</th>
                    <th>Why</th>
                  </tr>
                </thead>
                <tbody>
                  {suggested.map((m) => {
                    const dup = duplicates.some(([slot]) => choices[m.termId] === slot);
                    return (
                      <tr key={m.termId}>
                        <td>{m.label}</td>
                        <td>
                          <select
                            aria-label={`Slot for ${m.label}`}
                            value={choices[m.termId] ?? 'special'}
                            onChange={(e) => setChoices({ ...choices, [m.termId]: e.target.value as SlotChoice })}
                            style={dup ? { borderColor: 'var(--bad)' } : undefined}
                          >
                            {REGULAR_SLOTS.map((s) => (
                              <option key={s} value={s}>
                                {slotLabel(s)}
                              </option>
                            ))}
                            <option value="special">Special Term</option>
                          </select>
                        </td>
                        <td>
                          {choices[m.termId] === (m.slot ?? 'special') ? m.reason : 'Your choice.'}{' '}
                          {!m.certain && choices[m.termId] === (m.slot ?? 'special') && <ReviewTag>check</ReviewTag>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn" onClick={() => setChoices(initialChoices(suggested))}>
                Reset to suggestions
              </button>
            </div>
            {duplicates.length > 0 && (
              <div className="alert alert-bad" style={{ marginTop: 10 }}>
                Two semesters share a slot: {duplicates.map(([slot, labels]) => `${slot} (${labels.join(' and ')})`).join('; ')}. Give each
                its own slot (or use Special Term) to continue.
              </div>
            )}

            {assumedInPreview.length > 0 && (
              <div className="alert alert-warn" style={{ marginTop: 10 }}>
                {assumedInPreview.length} module{assumedInPreview.length === 1 ? '' : 's'} had an unrecognised type and will be saved as General
                with a warning tag. You can set the real type later.
                <ul className="plain">
                  {assumedInPreview.map(({ t, m }) => (
                    <li key={m.id}>
                      {m.code || m.title || 'Unnamed module'} in {t.label} <ReviewTag>type assumed</ReviewTag>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {otherWarnings.filter((w) => w.code !== 'module-type-defaulted').length > 0 && (
              <div className="alert alert-warn" style={{ marginTop: 10 }}>
                Also to check:
                <ul className="plain">
                  {otherWarnings
                    .filter((w) => w.code !== 'module-type-defaulted')
                    .map((w, i) => (
                      <li key={i}>{w.message}</li>
                    ))}
                </ul>
              </div>
            )}

            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn btn-primary" disabled={duplicates.length > 0} onClick={() => void onSave()}>
                {saved ? 'Replace saved plan' : 'Save as my plan'}
              </button>
              <button className="btn" onClick={clearPreview}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>
    </>
  );
}
