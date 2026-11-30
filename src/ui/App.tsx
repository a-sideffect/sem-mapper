import { useEffect, useState } from 'react';
import { AppDataProvider, useAppData } from './AppData';
import { AuditHub, type AuditSection } from './features/audit/AuditHub';
import { ScenariosPage } from './features/ScenariosPage';
import { PlannerPage } from './features/planner/PlannerPage';
import { SettingsHub, type SettingsSection } from './features/settings/SettingsHub';
import { TrackerPage } from './features/TrackerPage';
import { programme, services } from './services';
import { download, takeAfterSetup } from './setup';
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
  const { ready, plan, theme, toggleTheme, refresh } = useAppData();

  const goPlanner = () => setTab('planner');
  const goImport = () => {
    setSettingsSection('data');
    setTab('settings');
  };

  // First run after setting a programme up: fill the recommended schedule, or open Settings → Data to import a transcript first.
  const [after] = useState(takeAfterSetup);
  useEffect(() => {
    if (!ready || !after) return;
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
  }, [ready]);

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
            <p className="subtitle">NTU {programme.name} semester planner</p>
          </div>
          <div className="header-actions">
            <nav className="tabs" role="tablist" aria-label="Sections">
              {TABS.map(([id, label]) => (
                <button key={id} className="tab" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                  {label}
                </button>
              ))}
            </nav>
            <button className="btn" onClick={() => void onExport()} disabled={!plan} title={plan ? 'Download your plan as a JSON file' : 'Nothing to export yet'}>
              ⬇ Export
            </button>
            <button className="btn btn-icon" onClick={() => void toggleTheme()} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
              {theme === 'dark' ? '☀️' : '🌙'}
            </button>
          </div>
        </div>
      </header>
      <main className="container">
        {exportError && <div className="alert alert-bad">{exportError}</div>}
        {tab === 'planner' && <PlannerPage goImport={goImport} />}
        {tab === 'audit' && <AuditHub section={auditSection} onSection={setAuditSection} goPlanner={goPlanner} />}
        {tab === 'gpa' && <TrackerPage goImport={goImport} goPlanner={goPlanner} />}
        {tab === 'scenarios' && <ScenariosPage goPlanner={goPlanner} />}
        {tab === 'settings' && <SettingsHub section={settingsSection} onSection={setSettingsSection} />}
      </main>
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
