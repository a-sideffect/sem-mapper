import { useEffect, useState } from 'react';
import type { PrereqExplanation } from '../../app/services/PrereqService';
import type { NodeResult, PrereqNode, Readiness } from '../../domain/prereq';
import { useAppData } from '../AppData';
import { services } from '../services';
import { Modal } from './Modal';

export const READINESS_ICON: Record<Readiness, string> = { met: '✅', unknown: '⚠️', unmet: '❌' };
export const READINESS_WORD: Record<Readiness, string> = { met: 'Prerequisites met', unknown: 'Some prerequisites cannot be checked', unmet: 'Prerequisites not met' };

function leafText(node: PrereqNode, titles: Record<string, string>): string {
  switch (node.kind) {
    case 'module':
      return `${node.code}${titles[node.code] ? `: ${titles[node.code]}` : ''}${node.coreq ? ' (co-requisite: same semester or earlier)' : ''}`;
    case 'standing':
      return `Year ${node.year} standing`;
    case 'semesters':
      return `${node.count} semesters completed`;
    case 'pending':
      return 'TBC (pending approval)';
    default:
      return '';
  }
}

/** One node of the prerequisite tree. With a result it shows the status and the reason; without one it shows the structure only. */
function Tree({ node, result, titles }: { node: PrereqNode; result: NodeResult | undefined; titles: Record<string, string> }) {
  const icon = result ? READINESS_ICON[result.status] : '•';
  if (node.kind === 'and' || node.kind === 'or') {
    return (
      <li>
        <div className="tree-row">
          <span aria-hidden="true">{icon}</span>
          <span>
            <b>{node.kind === 'and' ? 'All of these' : 'One of these'}</b>
            {result && <span className="hint"> {result.detail}</span>}
          </span>
        </div>
        <ul className="tree">
          {node.children.map((c, i) => (
            <Tree key={i} node={c} result={result?.children?.[i]} titles={titles} />
          ))}
        </ul>
      </li>
    );
  }
  return (
    <li>
      <div className="tree-row">
        <span aria-hidden="true">{icon}</span>
        <span>
          {leafText(node, titles)}
          {result && <span className="hint tree-detail"> {result.detail}</span>}
        </span>
      </div>
    </li>
  );
}

/**
 * The prerequisites of one module: the text as written, a tree showing what is met, and what the module unlocks.
 * With `moduleId` it judges that placement in the plan; otherwise the first placement of the code, if any.
 */
export function PrereqDialog({ code, moduleId, onClose }: { code: string; moduleId?: string; onClose(): void }) {
  const { plan } = useAppData();
  const [info, setInfo] = useState<PrereqExplanation | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const planData = plan?.plan ?? null;
  useEffect(() => {
    let alive = true;
    services.prereqs
      .explain(planData, code, moduleId)
      .then((r) => alive && setInfo(r))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [planData, code, moduleId]);

  return (
    <Modal title={`Prerequisites: ${code}`} onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
      {error && <div className="alert alert-bad">{error}</div>}
      {info === undefined && !error && <p className="hint">Loading…</p>}
      {info === null && <p className="hint">The catalogue has no entry for {code}, so nothing is known about its prerequisites.</p>}
      {info && (
        <>
          <p><b>{info.code}</b> {info.title}</p>
          <p className="hint" style={{ marginTop: 4 }}>
            As written in the sheet: <i>{info.raw || 'Nil (no prerequisites)'}</i>. Prerequisites and offerings in the sheet are indicative, and they only ever warn:
            you can always plan a module anywhere.
          </p>

          {info.evaluation && info.placement && (
            <div className={`alert ${info.evaluation.status === 'met' ? 'alert-ok' : info.evaluation.status === 'unmet' ? 'alert-bad' : 'alert-warn'}`} style={{ marginTop: 10 }}>
              {READINESS_ICON[info.evaluation.status]} <b>{READINESS_WORD[info.evaluation.status]}</b> for {info.code} in {info.placement.termLabel} ({info.placement.status}).
            </div>
          )}
          {!info.placement && <p className="hint" style={{ marginTop: 10 }}>This module is not in your plan, so the tree below shows only what it needs.</p>}

          <h3 className="dlg-h">What it needs</h3>
          {info.parsed.kind === 'none' && <p className="hint">Nothing.</p>}
          {info.parsed.kind === 'unparseable' && (
            <div className="alert alert-warn">⚠️ This text could not be read ({info.parsed.reason}). Check it by hand: <i>{info.parsed.raw}</i></div>
          )}
          {info.parsed.kind === 'tree' && (
            <ul className="tree tree-root">
              <Tree node={info.parsed.root} result={info.evaluation?.root} titles={info.titles} />
            </ul>
          )}

          <h3 className="dlg-h">What it unlocks</h3>
          {info.unlocks.length === 0 ? (
            <p className="hint">No module in the catalogue lists {info.code} as a prerequisite.</p>
          ) : (
            <ul className="plain unlock-list">
              {info.unlocks.map((u) => (
                <li key={u.code}>
                  <b>{u.code}</b> {u.title}{' '}
                  {u.coreq && <span className="pill">co-requisite</span>} {u.alternative && <span className="pill">one of several options</span>}
                  {u.inPlan && (
                    <span className="pill">
                      in your plan: {u.inPlan.termLabel} {u.inPlan.status ? READINESS_ICON[u.inPlan.status] : ''}
                    </span>
                  )}
                  <div className="hint">Needs: {u.raw}</div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Modal>
  );
}
