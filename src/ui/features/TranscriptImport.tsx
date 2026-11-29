import { useMemo, useState } from 'react';
import { ALL_GRADES, MODULE_TYPES, REGULAR_SLOTS, isRegularSlot, type RegularSlot } from '../../domain/model';
import { rowProblems, type TranscriptTarget } from '../../app/import/transcriptCommit';
import type { TranscriptGroup, TranscriptRow } from '../../app/import/transcriptParser';
import { useAppData } from '../AppData';
import { services } from '../services';

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

const encode = (t: TranscriptTarget): string => (t.kind === 'term' ? `term:${t.termId}` : t.kind === 'slot' ? `slot:${t.slot}` : 'special');
function decode(value: string, label: string): TranscriptTarget {
  if (value.startsWith('term:')) return { kind: 'term', termId: value.slice(5) };
  if (value.startsWith('slot:')) {
    const slot = value.slice(5);
    if (isRegularSlot(slot)) return { kind: 'slot', slot, label };
  }
  return { kind: 'special', label };
}

/** Import from a transcript: paste text or upload a PDF, review every row, choose a term for each block, import. */
export function TranscriptImport({ onDone }: { onDone(message: string): void }) {
  const { plan: saved, refresh } = useAppData();
  const [stage, setStage] = useState<'paste' | 'review'>('paste');
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  const [groups, setGroups] = useState<TranscriptGroup[]>([]);
  const [targets, setTargets] = useState<TranscriptTarget[]>([]);
  const [error, setError] = useState<string | null>(null);

  const entries = useMemo(() => groups.map((g, i) => ({ rows: g.rows, target: targets[i] as TranscriptTarget })), [groups, targets]);
  const preview = useMemo(
    () => (stage === 'review' && targets.length === groups.length ? services.imports.previewTranscript(saved, entries) : null),
    [stage, saved, entries, targets.length, groups.length],
  );

  async function onPdf(file: File | undefined) {
    if (!file) return;
    setError(null);
    setStatus(`Reading ${file.name}…`);
    try {
      const extracted = await services.imports.extractPdfText(await file.arrayBuffer());
      setText(extracted);
      setStatus(
        extracted.trim()
          ? `Extracted text from ${file.name}. Review it below, then press Parse.`
          : `Could not find any text in ${file.name} (it may be a scanned image). Try pasting the text instead.`,
      );
    } catch (e) {
      setStatus('');
      setError(`Could not read that PDF: ${messageOf(e)}`);
    }
  }

  async function parse() {
    setError(null);
    const parsed = await services.imports.parseTranscript(text);
    setGroups(parsed);
    setTargets(services.imports.defaultTranscriptTargets(saved, parsed));
    setStage('review');
  }

  function updateRow(gi: number, ri: number, patch: Partial<TranscriptRow>) {
    setGroups(groups.map((g, i) => (i !== gi ? g : { ...g, rows: g.rows.map((r, j) => (j === ri ? { ...r, ...patch } : r)) })));
  }

  async function commit() {
    setError(null);
    try {
      const { result } = await services.imports.commitTranscript(saved, entries);
      await refresh();
      const skipped = result.skipped.length;
      onDone(
        `Imported ${result.imported} module${result.imported === 1 ? '' : 's'}` +
          (result.createdTerms ? ` into ${result.createdTerms} new term${result.createdTerms === 1 ? '' : 's'}` : '') +
          (skipped ? `. Skipped ${skipped} row${skipped === 1 ? '' : 's'}: ${result.skipped.map((s) => `${s.code || '(no code)'} (${s.reason})`).join('; ')}` : '.'),
      );
      setStage('paste');
      setText('');
      setStatus('');
    } catch (e) {
      setError(messageOf(e));
      await refresh();
    }
  }

  const freeSlots = REGULAR_SLOTS.filter((s) => !saved?.plan.terms.some((t) => t.slot === s));
  const existing = saved?.plan.terms ?? [];

  if (stage === 'paste') {
    return (
      <section className="card">
        <h2>Import from transcript</h2>
        <p className="hint">
          Upload your transcript PDF, or paste the text. It is read here in your browser and nothing is uploaded. You can review and fix every row before
          anything is added.
        </p>
        <div className="row" style={{ marginTop: 10 }}>
          <label className="btn btn-primary file-label">
            Upload PDF
            <input type="file" accept="application/pdf" onChange={(e) => { void onPdf(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          <span className="hint">or paste text into the box</span>
        </div>
        {status && <p className="hint" style={{ marginTop: 8 }}>{status}</p>}
        <textarea
          aria-label="Transcript text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'Code    Course    AU    Grade    Grade Point\nCC0903  MODULE CC0903  2.0  B  3.50\n...'}
        />
        {error && <div className="alert alert-bad" style={{ marginTop: 10 }}>{error}</div>}
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn btn-primary" disabled={!text.trim()} onClick={() => void parse()}>Parse</button>
        </div>
      </section>
    );
  }

  return (
    <section className="card">
      <h2>Review parsed modules</h2>
      {groups.length === 0 ? (
        <p className="hint">No modules could be detected in that text. Go back and check the format.</p>
      ) : (
        <p className="hint">Uncheck or edit anything that does not look right, choose the term each block belongs in, then import.</p>
      )}
      {groups.map((g, gi) => {
        const target = targets[gi] as TranscriptTarget;
        return (
          <div className="import-group" key={gi}>
            <div className="row">
              <strong>{g.label}</strong>
              <span className="hint">→</span>
              <select aria-label={`Term for ${g.label}`} value={encode(target)} onChange={(e) => setTargets(targets.map((t, i) => (i === gi ? decode(e.target.value, g.label) : t)))}>
                {existing.length > 0 && (
                  <optgroup label="Existing terms">
                    {existing.map((t) => (
                      <option key={t.id} value={`term:${t.id}`}>{t.label} ({t.slot ?? 'special'})</option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="New term">
                  {freeSlots.map((s: RegularSlot) => (
                    <option key={s} value={`slot:${s}`}>New term in {s}</option>
                  ))}
                  <option value="special">New Special Term</option>
                </optgroup>
              </select>
              {target.kind !== 'term' && (
                <input
                  type="text"
                  aria-label="New term name"
                  value={target.label}
                  onChange={(e) => setTargets(targets.map((t, i) => (i === gi && t.kind !== 'term' ? { ...t, label: e.target.value } : t)))}
                />
              )}
              <span className="hint">{g.rows.filter((r) => r.include).length}/{g.rows.length} selected</span>
            </div>
            <div className="table-wrap">
              <table className="editable">
                <thead>
                  <tr><th></th><th>Code</th><th>Name</th><th>AU</th><th>Type</th><th>Grade</th><th></th></tr>
                </thead>
                <tbody>
                  {g.rows.map((r, ri) => {
                    const problems = rowProblems(r);
                    return (
                      <tr key={r.id}>
                        <td className="check"><input type="checkbox" aria-label={`Include ${r.code}`} checked={r.include} onChange={(e) => updateRow(gi, ri, { include: e.target.checked })} /></td>
                        <td><input type="text" aria-label="Code" value={r.code} onChange={(e) => updateRow(gi, ri, { code: e.target.value })} /></td>
                        <td><input type="text" aria-label="Name" value={r.name} onChange={(e) => updateRow(gi, ri, { name: e.target.value })} /></td>
                        <td><input type="number" aria-label="AU" min={0} step={0.5} className="num-input" value={r.au} onChange={(e) => updateRow(gi, ri, { au: e.target.value })} /></td>
                        <td>
                          <select aria-label="Type" value={r.type} onChange={(e) => updateRow(gi, ri, { type: e.target.value })}>
                            {MODULE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                          </select>
                        </td>
                        <td>
                          <select aria-label="Grade" value={r.grade} onChange={(e) => updateRow(gi, ri, { grade: e.target.value })}>
                            {r.grade === '' && <option value="">—</option>}
                            {ALL_GRADES.map((x) => <option key={x} value={x}>{x}</option>)}
                          </select>
                        </td>
                        <td>{r.include && problems.length > 0 && <span className="tag-warn" title={problems.join(', ')}>⚠ check</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
      {preview && preview.skipped.length > 0 && (
        <div className="alert alert-warn">
          {preview.skipped.length} selected row{preview.skipped.length === 1 ? '' : 's'} cannot be imported yet:{' '}
          {preview.skipped.map((s) => `${s.code || '(no code)'} (${s.reason})`).join('; ')}
        </div>
      )}
      {error && <div className="alert alert-bad" style={{ marginTop: 10 }}>{error}</div>}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn" onClick={() => setStage('paste')}>← Back</button>
        <button className="btn btn-primary" disabled={!preview || preview.imported === 0} onClick={() => void commit()}>
          Import {preview?.imported ?? 0} module{preview?.imported === 1 ? '' : 's'}
        </button>
      </div>
    </section>
  );
}
