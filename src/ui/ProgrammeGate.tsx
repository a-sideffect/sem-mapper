import type { NoProgramme } from '../app/services/ProgrammeService';
import { Onboarding } from './features/programme/Onboarding';
import './styles.css';
import './planner.css';
import './programme.css';

/** Shown instead of the app when there is no programme to plan with: the first-run setup. */
export function ProgrammeGate({ why }: { why: NoProgramme }) {
  return <Onboarding why={why} />;
}
