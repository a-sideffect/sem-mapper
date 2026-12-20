import { Icon } from '../../components/Icon';
import { enterDemo } from '../../demo/demoMode';

/** A small, static picture of the planner for the landing page. Decorative: the text beside it says what it shows. */
function PlannerPreview() {
  const rows: [string, string, string, string][] = [
    ['QA2001', 'Data structures', '4 AU', 'A'],
    ['QA2010', 'Signals and systems', '3 AU', 'B+'],
    ['QB1002', 'Engineering maths II', '4 AU', 'A-'],
    ['CC0003', 'Ethics and society', '2 AU', ''],
  ];
  return (
    <div className="preview" aria-hidden="true">
      <div className="preview-head">
        <span className="preview-title">Year 2 · Semester 1</span>
        <span className="preview-load">13 / 24 AU</span>
      </div>
      <div className="progress"><div className="progress-fill" style={{ width: '54%' }} /></div>
      <ul>
        {rows.map(([code, title, au, grade]) => (
          <li key={code}>
            <span><b>{code}</b> <span className="hint">{title}</span></span>
            <span className="hint">{au}</span>
            <span className={grade ? 'preview-grade' : 'preview-planned'}>{grade || 'planned'}</span>
          </li>
        ))}
      </ul>
      <div className="preview-audit">
        <div><span>Core</span><span className="text-ok">65 / 65 AU</span></div>
        <div className="progress"><div className="progress-fill" style={{ width: '100%' }} /></div>
        <div><span>Electives</span><span className="hint">12 / 18 AU</span></div>
        <div className="progress"><div className="progress-fill" style={{ width: '66%' }} /></div>
      </div>
    </div>
  );
}

/** The first thing a new visitor sees: what the app does, and two ways in. */
export function Landing({ onStart }: { onStart(): void }) {
  return (
    <div className="landing">
      <header className="landing-bar">
        <span className="landing-brand">Sem Mapper</span>
        <button className="btn btn-quiet" onClick={enterDemo}>
          Try the demo
        </button>
      </header>

      <section className="landing-hero">
        <div className="landing-copy">
          <h1>Plan your degree, semester by semester.</h1>
          <p className="landing-lede">
            Lay out every semester, check the plan against your programme’s requirements, and see your CGPA and what it takes to graduate.
          </p>
          <div className="row landing-actions">
            <button className="btn btn-primary btn-lg" onClick={onStart}>
              Start my plan
              <Icon name="arrowRight" size={18} />
            </button>
            <button className="btn btn-lg" onClick={enterDemo}>
              <Icon name="play" size={16} />
              Try the demo
            </button>
          </div>
          <p className="hint">Free, with no account. Your plan stays on this device.</p>
        </div>
        <PlannerPreview />
      </section>

      <section className="landing-points" aria-label="What it does">
        <div>
          <h2>Plan</h2>
          <p>Every semester from Year 1 to Year 4, plus special terms, exchange and internship. Drag modules between semesters; load and prerequisites are checked as you go.</p>
        </div>
        <div>
          <h2>Check</h2>
          <p>Progress against every requirement of your programme, and a graduation check that says what is missing and how to fix it.</p>
        </div>
        <div>
          <h2>Track</h2>
          <p>Your CGPA by semester, your S/U allowance, and the grades you need to reach a target CGPA.</p>
        </div>
      </section>

      <footer className="landing-foot hint">
        Unofficial planning aid. Requirements come from the curriculum files you import; always confirm important decisions with your school.
      </footer>
    </div>
  );
}
