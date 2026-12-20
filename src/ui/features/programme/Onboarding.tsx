import { useState } from 'react';
import type { NoProgramme } from '../../../app/services/ProgrammeService';
import type { ProgrammeRecord } from '../../../domain/model';
import { activeVersion } from '../../../domain/programme';
import { reloadAfterSetup } from '../../setup';
import { enterDemo } from '../../demo/demoMode';
import { ImportFlow } from './ImportFlow';
import { ManualForm } from './ManualForm';
import { SetupFileImport } from './SetupFileImport';

type Step = 'start' | 'upload' | 'manual' | 'setup' | 'done';

/**
 * First run (and any time no programme is available): choose to upload curriculum files or build by hand, review what was
 * found, confirm the requirements, then open the planner with the recommended schedule filled in, or import a transcript
 * first. Planning is not possible until a programme exists.
 */
export function Onboarding({ why }: { why: NoProgramme }) {
  const [step, setStep] = useState<Step>('start');
  const [saved, setSaved] = useState<ProgrammeRecord | null>(null);
  const hasSchedule = !!saved && (activeVersion(saved)?.programme.template.length ?? 0) > 0;
  const done = (r: ProgrammeRecord) => {
    setSaved(r);
    setStep('done');
  };

  return (
    <main className="container onboarding">
      <header className="onb-head">
        <h1>Sem Mapper</h1>
        <p className="hint">A planner for your degree. Set up your programme first: it is the list of modules and requirements your plan is checked against.</p>
      </header>
      {why.reason === 'plan-programme-missing' && (
        <div className="alert alert-warn" role="status">
          Your saved plan belongs to the programme <b>{why.programmeId}</b>, which is not stored on this computer. Your plan is untouched. Import that programme (its curriculum files or a setup file) to open it again.
        </div>
      )}

      {step === 'start' && (
        <section className="card">
          <h2>How do you want to set up your programme?</h2>
          <div className="onb-choices">
            <button className="onb-choice" onClick={() => setStep('upload')}>
              <b>Upload curriculum files</b>
              <span>Excel or PDF files from your school. The app reads the schedule, the buckets, the totals and the module lists, and shows you everything before saving.</span>
            </button>
            <button className="onb-choice" onClick={() => setStep('setup')}>
              <b>Use a shared setup file</b>
              <span>A file exported from Sem Mapper by someone with the same programme. It holds the programme only, never anyone's plan or grades.</span>
            </button>
            <button className="onb-choice" onClick={() => setStep('manual')}>
              <b>Build it by hand</b>
              <span>Name the programme, list its buckets, then add modules and requirements yourself.</span>
            </button>
          </div>
          <p className="hint onb-demo">
            Not ready yet? <button className="link-btn" onClick={enterDemo}>Try the demo</button>: a made-up programme with a sample plan and a short guide. It is kept apart from your own data.
          </p>
        </section>
      )}
      {step !== 'start' && step !== 'done' && <button className="link-btn" onClick={() => setStep('start')}>← Back</button>}
      {step === 'upload' && <ImportFlow onSaved={done} />}
      {step === 'manual' && <ManualForm onSaved={done} />}
      {step === 'setup' && <SetupFileImport onSaved={done} />}
      {step === 'done' && saved && (
        <section className="card">
          <h2>Your programme is ready</h2>
          <p><b>{saved.name} {saved.cohort}</b> is saved. Where next?</p>
          <div className="row">
            <button className="btn btn-primary" onClick={() => reloadAfterSetup('fill')}>{hasSchedule ? 'Open the planner with the recommended schedule' : 'Open the planner'}</button>
            <button className="btn" onClick={() => reloadAfterSetup('data')}>Import a transcript or old data first</button>
          </div>
          <p className="hint" style={{ marginTop: 8 }}>
            {hasSchedule ? 'The recommended schedule is added as planned modules; you can change anything. ' : 'This programme has no recommended schedule, so the planner starts empty. '}
            Importing a transcript or a gpa mapper file is in Settings → Data.
          </p>
        </section>
      )}
    </main>
  );
}
