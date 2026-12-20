import { useEffect, useRef, useState } from 'react';
import { AppDataProvider, useAppData } from './AppData';
import { AuditHub, type AuditSection } from './features/audit/AuditHub';
import { ScenariosPage } from './features/ScenariosPage';
import { PlannerPage } from './features/planner/PlannerPage';
import { SettingsHub, type SettingsSection } from './features/settings/SettingsHub';
import { TrackerPage } from './features/TrackerPage';
import { programme, services } from './services';
import { download, takeAfterSetup } from './setup';
import { demoMode, resetDemo } from './bootstrap';
import { leaveDemo } from './demo/demoMode';
import { Tour, tourSteps, type TourStep } from './demo/Tour';
import { Icon } from './components/Icon';
import './styles.css';
import './planner.css';
import './programme.css';

type Tab = 'planner' | 'audit' | 'gpa' | 'scenarios' | 'settings';

const TABS: readonly (readonly [Tab, string])[] = [
  ['planner', 'Planner'],
  ['audit', 'Audit'],
  ['gpa', 'GPA'],
  ['scenarios', 'Scenarios'],
  ['settings', 'Settings'],
];

/** Where the student was, kept for this browser tab only so a reload (after saving a programme edit) returns to the same place. */
const NAV_KEY = 'sem-mapper-nav';
const TOUR_SEEN_KEY = 'sem-mapper-demo-tour-seen';
interface Nav {
  tab: Tab;
  audit: AuditSection;
  settings: SettingsSection;
}
function readNav(): Nav {
  const fallback: Nav = { tab: 'planner', audit: 'audit', settings: 'programme' };
  try {
    const v = JSON.parse(sessionStorage.getItem(NAV_KEY) ?? 'null') as Partial<Nav> | null;
    if (!v) return fallback;
    return {
      tab: TABS.some(([id]) => id === v.tab) ? v.tab! : fallback.tab,
      audit: v.audit === 'graduation' || v.audit === 'summary' ? v.audit : 'audit',
      settings: (['programme', 'requirements', 'catalogue', 'rules', 'data', 'appearance'] as const).find((s) => s === v.settings) ?? 'programme',
    };
  } catch {
    return fallback;
  }
}

function Shell() {
  const [start] = useState(readNav);
  const [tab, setTab] = useState<Tab>(start.tab);
  const [auditSection, setAuditSection] = useState<AuditSection>(start.audit);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>(start.settings);
  useEffect(() => {
    try {
      sessionStorage.setItem(NAV_KEY, JSON.stringify({ tab, audit: auditSection, settings: settingsSection }));
    } catch {
      /* remembering the place is a convenience only */
    }
  }, [tab, auditSection, settingsSection]);
  const [exportError, setExportError] = useState<string | null>(null);
  const { ready, plan, error: loadError, theme, toggleTheme, refresh } = useAppData();

  // The guide: opened from the header, and once per browser tab when the demo starts.
  const [touring, setTouring] = useState(false);
  const [steps] = useState(() => tourSteps(demoMode));
  useEffect(() => {
    if (!ready || !demoMode) return;
    try {
      if (sessionStorage.getItem(TOUR_SEEN_KEY)) return;
      sessionStorage.setItem(TOUR_SEEN_KEY, '1');
    } catch {
      /* without session storage the guide simply opens each time */
    }
    setTouring(true);
  }, [ready]);
  const showStep = (step: TourStep) => {
    setTab(step.tab);
    if (step.audit) setAuditSection(step.audit);
    if (step.settings) setSettingsSection(step.settings);
  };

  const goPlanner = () => setTab('planner');
  const goImport = () => {
    setSettingsSection('data');
    setTab('settings');
  };

  // First run after setting a programme up: fill the recommended schedule, or open Settings → Data to import a transcript first.
  // Read sessionStorage inside the effect (guarded by a ref) so React 19 StrictMode does not consume and discard the flag on its first pass.
  const handledAfter = useRef(false);
  useEffect(() => {
    if (!ready || loadError || handledAfter.current) return;
    handledAfter.current = true;
    const after = takeAfterSetup();
    if (!after) return;
    if (after === 'data') {
      goImport();
      return;
    }
    if (plan === null) {
      services.planner
        .applyTemplate(null)
        .then(() => refresh())
        .catch((e: unknown) => setExportError(e instanceof Error ? e.message : String(e)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, loadError]);

  async function onResetDemo() {
    setExportError(null);
    try {
      await resetDemo();
    } catch (e) {
      setExportError(`Could not reset the demo: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function onExport() {
    try {
      const { filename, text } = await services.imports.buildExport();
      download(filename, text);
      setExportError(null);
    } catch (e) {
      setExportError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <>
      <header className="app-header no-print">
        <div className="header-inner">
          <div className="brand">
            <h1>Sem Mapper</h1>
            <p className="subtitle">{programme.name}</p>
          </div>
          <nav className="tabs" aria-label="Sections" data-tour="tabs">
            {TABS.map(([id, label]) => (
              <button key={id} className="tab" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
                {label}
              </button>
            ))}
          </nav>
          <div className="header-actions">
            <button className="btn btn-quiet" onClick={() => setTouring(true)} data-tour="guide" title="A short guide to each tab" aria-label="Guide">
              <Icon name="help" />
              <span className="btn-label">Guide</span>
            </button>
            <button className="btn btn-quiet" data-tour="export" onClick={() => void onExport()} disabled={!plan} title={plan ? 'Save a backup file of your plan' : 'Nothing to export yet'} aria-label="Export a backup">
              <Icon name="download" />
              <span className="btn-label">Export</span>
            </button>
            <button className="icon-btn" onClick={() => void toggleTheme()} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} title={theme === 'dark' ? 'Light theme' : 'Dark theme'}>
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
            </button>
          </div>
        </div>
      </header>
      <main className="container">
        {demoMode && (
          <div className="demo-bar no-print" role="status" data-tour="demo-bar">
            <span>
              <b>You are in the demo.</b> The programme and grades are made up, and nothing here touches your own plan.
            </span>
            <span className="row">
              <button className="btn btn-quiet btn-sm" onClick={() => void onResetDemo()}>
                <Icon name="reset" size={16} />
                Start over
              </button>
              <button className="btn btn-sm" onClick={leaveDemo}>
                Set up my own plan
                <Icon name="arrowRight" size={16} />
              </button>
            </span>
          </div>
        )}
        {exportError && <div className="alert alert-bad" role="alert">{exportError}</div>}
        {tab === 'planner' && <PlannerPage goImport={goImport} />}
        {tab === 'audit' && <AuditHub section={auditSection} onSection={setAuditSection} goPlanner={goPlanner} />}
        {tab === 'gpa' && <TrackerPage goImport={goImport} goPlanner={goPlanner} />}
        {tab === 'scenarios' && <ScenariosPage goPlanner={goPlanner} />}
        {tab === 'settings' && <SettingsHub section={settingsSection} onSection={setSettingsSection} />}
      </main>
      {touring && <Tour steps={steps} onNavigate={showStep} onClose={() => setTouring(false)} />}
    </>
  );
}

export function App() {
  return (
    <AppDataProvider>
      <Shell />
    </AppDataProvider>
  );
}
