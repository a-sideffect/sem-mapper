import { useState } from 'react';
import type { Term } from '../../../domain/model';
import { Modal } from '../../components/Modal';

interface Props {
  /** Every term, in schedule order. */
  terms: Term[];
  /** The term it is offered to follow first. */
  initialAfter?: string;
  onSubmit(afterTermId: string, label: string): Promise<string | null>;
  onClose(): void;
}

/** Add a Special Term: pick the semester it comes after, and optionally name it. */
export function SpecialTermDialog({ terms, initialAfter, onSubmit, onClose }: Props) {
  const [after, setAfter] = useState(initialAfter ?? terms[0]?.id ?? '');
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit() {
    setSaving(true);
    setError(null);
    const message = await onSubmit(after, label);
    setSaving(false);
    if (message) setError(message);
    else onClose();
  }

  return (
    <Modal
      title="Add a special term"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-quiet" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={saving || terms.length === 0} onClick={() => void submit()}>Add special term</button>
        </>
      }
    >
      {terms.length === 0 ? (
        <p className="hint">Add a semester first (use the dashed "Add semester" tiles), then a special term can go after it.</p>
      ) : (
        <>
          <p className="hint">A special term sits between two semesters, for example over the summer. It is optional, and it can hold modules like any other term.</p>
          <div className="form-grid">
            <label className="field wide">
              <span>It comes after</span>
              <select value={after} onChange={(e) => setAfter(e.target.value)}>
                {terms.map((t) => <option key={t.id} value={t.id}>{t.label}{t.slot ? ` (${t.slot})` : ' (special term)'}</option>)}
              </select>
            </label>
            <label className="field wide">
              <span>Name (optional)</span>
              <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Summer 2026. Left blank it is called Special Term 1, 2, ..." />
            </label>
          </div>
        </>
      )}
      {error && <div className="alert alert-bad" style={{ marginTop: 10 }} role="alert">{error}</div>}
    </Modal>
  );
}
