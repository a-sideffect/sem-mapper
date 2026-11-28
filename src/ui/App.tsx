import { useState } from 'react';
import { CataloguePage } from './features/CataloguePage';
import { ImportPage } from './features/ImportPage';
import './styles.css';

type Tab = 'catalogue' | 'import';

export function App() {
  const [tab, setTab] = useState<Tab>('catalogue');
  return (
    <>
      <header className="app-header">
        <div className="header-inner">
          <div className="brand">
            <h1>Sem Mapper</h1>
            <p className="subtitle">NTU Computer Engineering semester planner · Phase 1: data and storage</p>
          </div>
          <div className="tabs" role="tablist">
            <button className="tab" role="tab" aria-selected={tab === 'catalogue'} onClick={() => setTab('catalogue')}>
              Catalogue
            </button>
            <button className="tab" role="tab" aria-selected={tab === 'import'} onClick={() => setTab('import')}>
              Plan &amp; import
            </button>
          </div>
        </div>
      </header>
      <main className="container">{tab === 'catalogue' ? <CataloguePage /> : <ImportPage />}</main>
    </>
  );
}
