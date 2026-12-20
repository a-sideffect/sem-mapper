import { AuditPage } from '../AuditPage';
import { GraduationPage } from '../GraduationPage';
import { SummaryPage } from '../SummaryPage';

export type AuditSection = 'audit' | 'graduation' | 'summary';

const SECTIONS: readonly (readonly [AuditSection, string])[] = [
  ['audit', 'Degree audit'],
  ['graduation', 'Graduation check'],
  ['summary', 'Print summary'],
];

/** Everything about whether the plan meets the degree: the buckets, the graduation check and the printable summary. */
export function AuditHub({ section, onSection, goPlanner }: { section: AuditSection; onSection(s: AuditSection): void; goPlanner(): void }) {
  return (
    <>
      <nav className="seg sub-tabs no-print" role="tablist" aria-label="Audit sections" data-tour="audit-tabs">
        {SECTIONS.map(([id, label]) => (
          <button key={id} className="seg-btn" role="tab" aria-selected={section === id} onClick={() => onSection(id)}>{label}</button>
        ))}
      </nav>
      {section === 'audit' && <AuditPage goPlanner={goPlanner} />}
      {section === 'graduation' && <GraduationPage goPlanner={goPlanner} />}
      {section === 'summary' && <SummaryPage goPlanner={goPlanner} />}
    </>
  );
}
