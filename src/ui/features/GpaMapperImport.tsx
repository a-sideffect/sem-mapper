import { useMemo, useState } from 'react';
import { REGULAR_SLOTS } from '../../domain/model';
import { MigrationError, type MigrationResult, type TermMapping } from '../../app/import/gpaMapperMigration';
import type { SlotChoice } from '../../app/import/slotSuggestion';
import { useAppData } from '../AppData';
import { services } from '../services';

const slotLabel = (s: string) => `${s} · Year ${s[1]} Semester ${s[3]}`;
const initialChoices = (m: TermMapping[]): Record<string, SlotChoice> => Object.fromEntries(m.map((x) => [x.termId, x.slot ?? 'special']));
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function ReviewTag({ children }: { children: string }) {
  return <span className="tag-warn">⚠ {children}</span>;
}

/** Import of a file exported by the old gpa mapper app, with a per-semester choice of slot. */
export function GpaMapperImport({ text, onDone, onCancel }: { text: string; onDone(message: string): void; onCancel(): void }) {
  const { plan: saved, refresh } = useAppData();
  const first = useMemo(() => {
    try {
      return services.imports.previewGpaMapperImport(text);
    } catch (e) {
      return e instanceof MigrationError ? e : new MigrationError(messageOf(e));
    }
  }, [text]);

  const suggested = first instanceof MigrationError ? [] : first.termMappings;
  const [choices, setChoices] = useState<Record<string, SlotChoice>>(() => initialChoices(suggested));
  const [error, setError] = useState<string | null>(null);

  const preview: MigrationResult | null = useMemo(() => {
    if (first instanceof MigrationError) return null;
    try {
      return services.imports.previewGpaMapperImport(text, { slotAssignments: choices });
    } catch {
      return null;
    }
  }, [first, text, choices]);

  const duplicates = useMemo(() => {
    const seen = new Map<string, string[]>();
    for (const m of suggested) {
      const c = choices[m.termId];
      if (c && c !== 'special') seen.set(c, [...(seen.get(c) ?? []), m.label]);
    }
    return [...seen.entries()].filter(([, labels]) => labels.length > 1);
  }, [suggested, choices]);

  if (first instanceof MigrationError) return <div className="alert alert-bad" style={{ marginTop: 10 }}>{first.message}</div>;
  if (!preview) return null;

  const assumed = preview.plan.terms.flatMap((t) => t.modules.filter((m) => m.typeAssumed).map((m) => ({ t, m })));
  const other = preview.warnings.filter((w) => !w.code.startsWith('term-slot') && w.code !== 'term-made-special' && w.code !== 'module-type-defaulted');

  async function save() {
    if (!preview || duplicates.length > 0) return;
    if (saved && !window.confirm('Replace your saved plan with this import? The old version is kept as a backup.')) return;
    try {
      await services.imports.commitGpaMapperImport(preview, saved ? saved.revision : null);
      await refresh();
      onDone(`Saved ${preview.stats.modules} modules in ${preview.stats.terms} terms.`);
    } catch (e) {
      setError(messageOf(e));
      await refresh();
    }
  }

  return (
    <div style={{ marginTop: 12 }}>
      <div className="alert alert-info">
        gpa mapper export · {preview.stats.terms} terms · {preview.stats.modules} modules ({preview.stats.planned} planned) · {preview.stats.skipped} skipped
        {preview.settingsOverrides.theme ? ` · theme: ${preview.settingsOverrides.theme}` : ''}
      </div>

      <h3 style={{ fontSize: 14, margin: '14px 0 4px' }}>Where does each semester go?</h3>
      <p className="hint">
        Suggestions come from the semester names (for example “Year 2 Semester 1”, “AY24/25 Sem 2”, “Sem 1”) and from the order of the other semesters in
        the file. Change any of them.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Old semester</th><th>Place it in</th><th>Why</th></tr>
          </thead>
          <tbody>
            {suggested.map((m) => {
              const dup = duplicates.some(([slot]) => choices[m.termId] === slot);
              const unchanged = choices[m.termId] === (m.slot ?? 'special');
              return (
                <tr key={m.termId}>
                  <td>{m.label}</td>
                  <td>
                    <select
                      aria-label={`Slot for ${m.label}`}
                      value={choices[m.termId] ?? 'special'}
                      onChange={(e) => setChoices({ ...choices, [m.termId]: e.target.value as SlotChoice })}
                      className={dup ? 'select-bad' : ''}
                    >
                      {REGULAR_SLOTS.map((s) => <option key={s} value={s}>{slotLabel(s)}</option>)}
                      <option value="special">Special Term</option>
                    </select>
                  </td>
                  <td>
                    {unchanged ? m.reason : 'Your choice.'} {!m.certain && unchanged && <ReviewTag>check</ReviewTag>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <button className="btn" onClick={() => setChoices(initialChoices(suggested))}>Reset to suggestions</button>
      </div>
      {duplicates.length > 0 && (
        <div className="alert alert-bad" style={{ marginTop: 10 }}>
          Two semesters share a slot: {duplicates.map(([slot, labels]) => `${slot} (${labels.join(' and ')})`).join('; ')}. Give each its own slot (or use
          Special Term) to continue.
        </div>
      )}
      {assumed.length > 0 && (
        <div className="alert alert-warn" style={{ marginTop: 10 }}>
          {assumed.length} module{assumed.length === 1 ? '' : 's'} had an unrecognised type and will be saved as General with a warning tag. You can set the real
          type later.
          <ul className="plain">
            {assumed.map(({ t, m }) => (
              <li key={m.id}>{m.code || m.title || 'Unnamed module'} in {t.label} <ReviewTag>type assumed</ReviewTag></li>
            ))}
          </ul>
        </div>
      )}
      {other.length > 0 && (
        <div className="alert alert-warn" style={{ marginTop: 10 }}>
          Also to check:
          <ul className="plain">{other.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
        </div>
      )}
      {error && <div className="alert alert-bad" style={{ marginTop: 10 }}>{error}</div>}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn btn-primary" disabled={duplicates.length > 0} onClick={() => void save()}>
          {saved ? 'Replace saved plan' : 'Save as my plan'}
        </button>
        <button className="btn btn-quiet" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
