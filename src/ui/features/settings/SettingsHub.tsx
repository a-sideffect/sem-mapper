import { CataloguePage } from '../CataloguePage';
import { ImportPage } from '../ImportPage';
import { SettingsPage } from '../SettingsPage';
import { AppearanceTab } from '../programme/AppearanceTab';
import { CatalogueEditor } from '../programme/CatalogueEditor';
import { ProgrammeTab } from '../programme/ProgrammeTab';
import { RequirementsTab } from '../programme/RequirementsTab';

export type SettingsSection = 'programme' | 'requirements' | 'catalogue' | 'rules' | 'data' | 'appearance';

const SECTIONS: readonly (readonly [SettingsSection, string])[] = [
  ['programme', 'Programme'],
  ['requirements', 'Requirements'],
  ['catalogue', 'Module catalogue'],
  ['rules', 'Rules & limits'],
  ['data', 'Data'],
  ['appearance', 'Appearance'],
];

/** Settings, grouped: the programme and what it requires, the catalogue, the app's own rules, your data, appearance. */
export function SettingsHub({ section, onSection }: { section: SettingsSection; onSection(s: SettingsSection): void }) {
  return (
    <>
      <nav className="seg sub-tabs" aria-label="Settings sections" data-tour="settings-tabs">
        {SECTIONS.map(([id, label]) => (
          <button key={id} className="seg-btn" aria-current={section === id ? 'page' : undefined} onClick={() => onSection(id)}>{label}</button>
        ))}
      </nav>
      {section === 'programme' && <ProgrammeTab />}
      {section === 'requirements' && <RequirementsTab />}
      {section === 'catalogue' && (
        <>
          <CataloguePage />
          <CatalogueEditor />
        </>
      )}
      {section === 'rules' && <SettingsPage />}
      {section === 'data' && <ImportPage />}
      {section === 'appearance' && <AppearanceTab />}
    </>
  );
}
