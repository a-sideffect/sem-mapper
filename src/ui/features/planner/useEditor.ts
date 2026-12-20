import { useCallback, useRef, useState } from 'react';
import type { LoadedPlan } from '../../../app/services/PlanService';
import { errorMessage } from '../../format';
import { useAppData } from '../../AppData';

const messageOf = errorMessage;

/**
 * Runs plan edits one at a time, each against the newest saved plan, then reloads the app data.
 * `run` resolves to null on success or the error message; with `silent` the page-level banner is not shown
 * (a dialog shows the message itself).
 */
export function useEditor() {
  const { plan, refresh } = useAppData();
  const current = useRef<LoadedPlan | null>(plan);
  // Keep the newest plan seen (or switch cleanly if the plan id changed); never step back to an older revision while a refresh is in flight.
  if (!plan) current.current = null;
  else if (!current.current || plan.plan.id !== current.current.plan.id || plan.revision >= current.current.revision) current.current = plan;

  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    (change: (cur: LoadedPlan | null) => Promise<LoadedPlan>, opts: { silent?: boolean } = {}): Promise<string | null> => {
      pending.current += 1;
      setBusy(true);
      const job = chain.current.then(async (): Promise<string | null> => {
        try {
          current.current = await change(current.current);
          setError(null);
          await refresh();
          return null;
        } catch (e) {
          const message = messageOf(e);
          if (!opts.silent) setError(message);
          current.current = null;
          await refresh();
          return message;
        } finally {
          pending.current -= 1;
          if (pending.current === 0) setBusy(false);
        }
      });
      chain.current = job;
      return job;
    },
    [refresh],
  );

  return { run, busy, error, clearError: () => setError(null) };
}
