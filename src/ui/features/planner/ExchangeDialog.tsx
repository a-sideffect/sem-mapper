import { useMemo, useState } from 'react';
import type { ExchangeMapping, ExchangeStatus, ModuleDef, Term } from '../../../domain/model';
import { exchangeBlock } from '../../../domain/exchange/barred';
import { EXCHANGE_BUCKETS, EXCHANGE_BUCKET_LABELS, exchangeLimitsText, validateExchangeInput, type ExchangeInput } from '../../../domain/exchange/edit';
import { ruleParams } from '../../../domain/requirements';
import { useAppData } from '../../AppData';
import { programme } from '../../services';
import { Modal } from '../../components/Modal';

export type ExchangeTarget = { mode: 'add'; termId: string } | { mode: 'edit'; mapping: ExchangeMapping };

interface Props {
  target: ExchangeTarget;
  terms: Term[];
  catalogue: ModuleDef[];
  onSubmit(input: ExchangeInput): Promise<string | null>;
  onClose(): void;
}

type TargetChoice = 'equivalent' | (typeof EXCHANGE_BUCKETS)[number];

/** Add or edit one exchange (host) module: where it counts at NTU, whether it is approved, and the result. */
export function ExchangeDialog({ target, terms, catalogue, onSubmit, onClose }: Props) {
  const editing = target.mode === 'edit' ? target.mapping : null;
  const { settings } = useAppData();
  const limits = exchangeLimitsText(ruleParams(programme, settings.effective).award);
  const [termId, setTermId] = useState(editing?.termId ?? (target.mode === 'add' ? target.termId : ''));
  const [hostCode, setHostCode] = useState(editing?.hostCode ?? '');
  const [hostTitle, setHostTitle] = useState(editing?.hostTitle ?? '');
  const [hostAU, setHostAU] = useState(editing ? String(editing.hostAU) : '3');
  const [choice, setChoice] = useState<TargetChoice>(editing ? (editing.target.kind === 'equivalent' ? 'equivalent' : editing.target.bucket) : 'equivalent');
  const [equivalent, setEquivalent] = useState(editing?.target.kind === 'equivalent' ? editing.target.code : '');
  const [status, setStatus] = useState<ExchangeStatus>(editing?.status ?? 'pending');
  const [grade, setGrade] = useState<'' | 'Pass' | 'Fail'>(editing?.grade ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const input: ExchangeInput = {
    termId,
    hostCode,
    hostTitle,
    hostAU: Number(hostAU),
    target: choice === 'equivalent' ? { kind: 'equivalent', code: equivalent } : { kind: 'bucket', bucket: choice },
    status,
    grade,
  };
  const problems = validateExchangeInput(input);
  // what the programme says cannot be done on exchange is not offered as a target, and a module that is one is flagged
  const byCode = useMemo(() => new Map(catalogue.map((m) => [m.code.toUpperCase(), m] as const)), [catalogue]);
  const blockedBuckets = EXCHANGE_BUCKETS.filter((b) => exchangeBlock(programme, settings.effective, { kind: 'bucket', bucket: b }, byCode).blocked && !(editing?.target.kind === 'bucket' && editing.target.bucket === b));
  const offered = EXCHANGE_BUCKETS.filter((b) => !blockedBuckets.includes(b));
  const block = exchangeBlock(programme, settings.effective, input.target, byCode);
  const equivalentDef = choice === 'equivalent' ? catalogue.find((m) => m.code.toUpperCase() === equivalent.trim().toUpperCase()) : undefined;

  async function submit() {
    setError(null);
    if (problems.length > 0) {
      setError(problems.join(' '));
      return;
    }
    setSaving(true);
    const message = await onSubmit(input);
    setSaving(false);
    if (message) setError(message);
    else onClose();
  }

  return (
    <Modal
      title={editing ? `Edit ${editing.hostCode}` : 'Add an exchange module'}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-quiet" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={saving} onClick={() => void submit()}>{editing ? 'Save changes' : 'Add exchange module'}</button>
        </>
      }
    >
      <p className="hint">Exchange modules are pass/fail: they count toward AU and the bucket you map them to, and never toward your CGPA.</p>
      <div className="form-grid">
        <label className="field">
          <span>Host module code</span>
          <input value={hostCode} onChange={(e) => setHostCode(e.target.value)} placeholder="e.g. HX3210" autoFocus />
        </label>
        <label className="field">
          <span>AU credited at NTU</span>
          <input type="number" min={0} step={0.5} value={hostAU} onChange={(e) => setHostAU(e.target.value)} />
        </label>
        <label className="field wide">
          <span>Host module title</span>
          <input value={hostTitle} onChange={(e) => setHostTitle(e.target.value)} />
        </label>
        <label className="field wide">
          <span>Counts at NTU as</span>
          <select value={choice} onChange={(e) => setChoice(e.target.value as TargetChoice)}>
            <option value="equivalent">An NTU module (equivalent)</option>
            {offered.map((b) => <option key={b} value={b}>{EXCHANGE_BUCKET_LABELS[b]} (no specific NTU module)</option>)}
          </select>
        </label>
        {blockedBuckets.length > 0 && <p className="hint wide">{blockedBuckets.map((b) => EXCHANGE_BUCKET_LABELS[b]).join(', ')} modules cannot be done on exchange, so they are not offered here.</p>}
        {block.blocked && <div className="alert alert-warn wide" role="status">{block.reason} You can still save it, but the planner will warn about it.</div>}
        {choice === 'equivalent' && (
          <label className="field wide">
            <span>NTU module it is equivalent to</span>
            <input list="exchange-codes" value={equivalent} onChange={(e) => setEquivalent(e.target.value)} placeholder="e.g. QA4001" />
            <datalist id="exchange-codes">{catalogue.map((m) => <option key={m.code} value={m.code}>{m.title}</option>)}</datalist>
            <span className="hint">{equivalentDef ? `${equivalentDef.code}: ${equivalentDef.title} (${equivalentDef.type})` : equivalent.trim() ? 'Not in the catalogue: it will count as a General (unrestricted) elective.' : ''}</span>
          </label>
        )}
        {choice === 'generic-mpe' && <p className="hint wide">A generic MPE fills any MPE place. It counts toward a specialisation only if you pin it to one on the Audit page{limits}.</p>}
        <label className="field">
          <span>Approval status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as ExchangeStatus)}>
            <option value="approved">Approved</option>
            <option value="pending">Pending</option>
            <option value="rejected">Rejected</option>
          </select>
        </label>
        <label className="field">
          <span>Result</span>
          <select value={grade} onChange={(e) => setGrade(e.target.value as '' | 'Pass' | 'Fail')}>
            <option value="">Not done yet</option>
            <option value="Pass">Pass</option>
            <option value="Fail">Fail</option>
          </select>
        </label>
        <label className="field wide">
          <span>Semester</span>
          <select value={termId} onChange={(e) => setTermId(e.target.value)}>
            {terms.map((t) => <option key={t.id} value={t.id}>{t.label}{t.slot ? ` (${t.slot})` : ''}</option>)}
          </select>
        </label>
      </div>
      <p className="hint" style={{ marginTop: 8 }}>Only approved modules count in the degree audit. Pending and rejected ones are listed there but not counted.</p>
      {error && <div className="alert alert-bad" style={{ marginTop: 10 }} role="alert">{error}</div>}
    </Modal>
  );
}
