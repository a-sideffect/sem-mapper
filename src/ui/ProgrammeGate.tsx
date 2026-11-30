import type { NoProgramme } from '../app/services/ProgrammeService';
import './styles.css';

/** Shown instead of the app when there is no programme to plan with. Planning is not possible until one exists. */
export function ProgrammeGate({ why }: { why: NoProgramme }) {
  return (
    <main className="gate" style={{ maxWidth: 640, margin: '48px auto', padding: '0 16px' }}>
      <div className="card">
        <h1 style={{ fontSize: 20, marginBottom: 8 }}>{why.reason === 'none' ? 'Set up your programme' : 'Your plan’s programme is not set up'}</h1>
        {why.reason === 'none' ? (
          <p>
            Sem mapper needs a programme (your curriculum: modules, schedule and requirements) before it can plan. No programme is stored on this
            computer yet.
          </p>
        ) : (
          <p>
            Your saved plan belongs to the programme <strong>{why.programmeId}</strong>, but that programme is not stored on this computer. Your plan is
            untouched. It will open again once that programme is available; nothing was switched to another programme.
          </p>
        )}
        <p className="muted" style={{ marginTop: 12 }}>
          Importing a curriculum file, or building a programme by hand, arrives in a later step of this update. Nothing on this screen changes your data.
        </p>
        <button type="button" className="btn" style={{ marginTop: 12 }} onClick={() => window.location.reload()}>
          Check again
        </button>
      </div>
    </main>
  );
}
