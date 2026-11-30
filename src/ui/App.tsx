import { useState } from 'react';
import { AppDataProvider, useAppData } from './AppData';
import { CataloguePage } from './features/CataloguePage';
import { AuditPage } from './features/AuditPage';
import { GraduationPage } from './features/GraduationPage';
import { ScenariosPage } from './features/ScenariosPage';
import { SummaryPage } from './features/SummaryPage';
import { ImportPage } from './features/ImportPage';
import { PlannerPage } from './features/planner/PlannerPage';
import { SettingsPage } from './features/SettingsPage';
import { TrackerPage } from './features/TrackerPage';
import { programme, services } from './services';
import './styles.css';
import './planner.css';

type Tab = 'planner' | 'audit' | 'graduation' | 'scenarios' | 'summary' | 'tracker' | 'import' | 'catalogue' | 'settings';

function download(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function Shell() {
  const [tab, setTab] = useState<Tab>('planner');
  const [exportError, setExportError] = useState<string | null>(null);
  const { plan, theme, toggleTheme } = useAppData();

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
              {(
                [
                  ['planner', 'Planner'],
                  ['audit', 'Audit'],
                  ['graduation', 'Graduation'],
                  ['scenarios', 'Scenarios'],
                  ['summary', 'Summary'],
                  ['tracker', 'Tracker'],
                  ['import', 'Import'],
                  ['catalogue', 'Catalogue'],
                  ['settings', 'Settings'],
                ] as const
              ).map(([id, label]) => (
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
        {tab === 'planner' && <PlannerPage goImport={() => setTab('import')} />}
        {tab === 'audit' && <AuditPage goPlanner={() => setTab('planner')} />}
        {tab === 'graduation' && <GraduationPage goPlanner={() => setTab('planner')} />}
        {tab === 'scenarios' && <ScenariosPage goPlanner={() => setTab('planner')} />}
        {tab === 'summary' && <SummaryPage goPlanner={() => setTab('planner')} />}
        {tab === 'tracker' && <TrackerPage goImport={() => setTab('import')} goPlanner={() => setTab('planner')} />}
        {tab === 'import' && <ImportPage />}
        {tab === 'catalogue' && <CataloguePage />}
        {tab === 'settings' && <SettingsPage />}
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
