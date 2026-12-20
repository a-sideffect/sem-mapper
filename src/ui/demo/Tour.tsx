import { useEffect, useRef, useState } from 'react';
import type { AuditSection } from '../features/audit/AuditHub';
import type { SettingsSection } from '../features/settings/SettingsHub';

export type TourTab = 'planner' | 'audit' | 'gpa' | 'scenarios' | 'settings';

export interface TourStep {
  /** The tab to open for this step. */
  tab: TourTab;
  audit?: AuditSection;
  settings?: SettingsSection;
  /** Value of the data-tour attribute to highlight. When it is not on the page, the step is shown without a highlight. */
  target: string;
  title: string;
  body: string;
}

export function tourSteps(demo: boolean): TourStep[] {
  return [
    {
      tab: 'planner',
      target: 'tabs',
      title: 'Welcome to Sem Mapper',
      body: 'It plans your degree semester by semester and checks the plan against your programme. This guide shows each tab in about a minute. Press Esc to leave it at any time.',
    },
    {
      tab: 'planner',
      target: 'planner-head',
      title: 'Planner: lay out every semester',
      body: 'Year 1 Semester 1 to Year 4 Semester 2, plus special terms. Add modules from the catalogue or type your own, and drag them between semesters.',
    },
    {
      tab: 'planner',
      target: 'term',
      title: 'A semester',
      body: 'Each semester shows its AU against the limit. Mark a module completed with its grade, or planned with an expected grade. Use the ⋯ menu on a module to change it, or on a semester to mark it as an internship or exchange.',
    },
    {
      tab: 'planner',
      target: 'checks',
      title: 'Checks as you plan',
      body: 'AU load, when a module is offered, and prerequisites are checked on every change. They only warn: you can always place a module anywhere.',
    },
    {
      tab: 'audit',
      audit: 'audit',
      target: 'audit-tabs',
      title: 'Audit: will this plan graduate?',
      body: 'Degree audit shows progress against every requirement and suggests modules for the gaps. Graduation check lists what passes, what to look at and what stops you graduating, with a fix for each. Print summary gives a copy to keep.',
    },
    {
      tab: 'gpa',
      target: 'gpa',
      title: 'GPA',
      body: 'CGPA and GPA per semester, how much of your FGO (S/U) allowance you have used, the FGO optimizer that picks the best modules to convert, and the grades you need for a target CGPA.',
    },
    {
      tab: 'scenarios',
      target: 'scenarios',
      title: 'Scenarios',
      body: 'Save copies of your plan (an exchange semester, a different specialisation) and compare them side by side.',
    },
    {
      tab: 'settings',
      settings: 'programme',
      target: 'settings-tabs',
      title: 'Settings',
      body: 'Import your programme from your school’s curriculum files, edit the requirements and module catalogue, import a transcript, and change limits and the theme.',
    },
    {
      tab: 'planner',
      target: 'export',
      title: 'Your data stays with you',
      body: 'Your plan is saved on this device only, never uploaded. Use Export for a backup file now and then; Settings → Data imports it again, also on another device.',
    },
    demo
      ? {
          tab: 'planner',
          target: 'demo-bar',
          title: 'This is the demo',
          body: 'Everything here is made up, and changes stay in the demo. Try things out, then choose “Set up my own plan” to start with your programme. The Guide button opens this tour again.',
        }
      : {
          tab: 'planner',
          target: 'guide',
          title: 'That’s the tour',
          body: 'Open it again any time with the Guide button. To explore with sample data first, try the demo from the setup screen or add ?demo to the address.',
        },
  ];
}

interface TourProps {
  steps: TourStep[];
  onNavigate(step: TourStep): void;
  onClose(): void;
}

const HIGHLIGHT = 'tour-target';

/** A step-by-step guide: opens each step's tab, highlights one element and explains it in a card. */
export function Tour({ steps, onNavigate, onClose }: TourProps) {
  const [i, setI] = useState(0);
  const step = steps[i] as TourStep;
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    onNavigate(step);
    let el: Element | null = null;
    let tries = 0;
    let timer = 0;
    // Pages load their data first, so the target may appear a moment after the tab opens.
    const find = () => {
      el = document.querySelector(`[data-tour="${step.target}"]`);
      if (el) {
        el.classList.add(HIGHLIGHT);
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } else if (tries++ < 20) {
        timer = window.setTimeout(find, 100);
      }
    };
    find();
    cardRef.current?.focus();
    return () => {
      window.clearTimeout(timer);
      (el as Element | null)?.classList.remove(HIGHLIGHT);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Do not close the tour underneath a modal dialog, and do not hijack arrow keys while typing.
      if (e.key === 'Escape') {
        if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
        onClose();
        return;
      }
      const target = e.target as HTMLElement | null;
      const inField =
        target !== null &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if (inField) return;
      if (e.key === 'ArrowRight') setI((n) => Math.min(n + 1, steps.length - 1));
      else if (e.key === 'ArrowLeft') setI((n) => Math.max(n - 1, 0));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, steps.length]);

  const last = i === steps.length - 1;
  return (
    <div className="tour-card no-print" role="dialog" aria-modal="false" aria-labelledby="tour-title" tabIndex={-1} ref={cardRef}>
      <p className="tour-count">
        Step {i + 1} of {steps.length}
      </p>
      <h2 id="tour-title">{step.title}</h2>
      <p>{step.body}</p>
      <div className="tour-actions">
        <button className="link-btn" onClick={onClose}>
          Skip the guide
        </button>
        <div className="row">
          {i > 0 && (
            <button className="btn" onClick={() => setI(i - 1)}>
              Back
            </button>
          )}
          <button className="btn btn-primary" onClick={() => (last ? onClose() : setI(i + 1))}>
            {last ? 'Done' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}
