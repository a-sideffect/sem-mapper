import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { LoadedPlan } from '../app/services/PlanService';
import type { LoadedSettings } from '../app/services/SettingsService';
import { resolveSettings } from '../domain/settings/resolve';
import { programme, services } from './services';

interface AppData {
  /** null until the first load finishes. */
  ready: boolean;
  plan: LoadedPlan | null;
  settings: LoadedSettings;
  /** The theme actually shown ('light' or 'dark'), after applying the system preference when none is saved. */
  theme: 'light' | 'dark';
  error: string | null;
  refresh(): Promise<void>;
  toggleTheme(): Promise<void>;
}

const defaults: LoadedSettings = { overrides: {}, effective: resolveSettings(programme.defaults, null), revision: null };
const Ctx = createContext<AppData | null>(null);

export function useAppData(): AppData {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppData must be used inside <AppDataProvider>');
  return v;
}

const systemTheme = (): 'light' | 'dark' =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

export function AppDataProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [plan, setPlan] = useState<LoadedPlan | null>(null);
  const [settings, setSettings] = useState<LoadedSettings>(defaults);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [p, s] = await Promise.all([services.plans.load(), services.settings.load()]);
      setPlan(p);
      setSettings(s);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const [osTheme, setOsTheme] = useState<'light' | 'dark'>(systemTheme);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setOsTheme(e.matches ? 'dark' : 'light');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const chosen = settings.effective.theme;
  const theme = chosen ?? osTheme;
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      // index.html reads this before the first paint; with no choice saved it follows the device there too
      if (chosen) localStorage.setItem('sem-mapper-theme', chosen);
      else localStorage.removeItem('sem-mapper-theme');
    } catch {
      /* the theme still applies; only the first paint may differ */
    }
  }, [theme, chosen]);

  const toggleTheme = useCallback(async () => {
    try {
      setSettings(await services.settings.setTheme(theme === 'dark' ? 'light' : 'dark', settings.revision));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      await refresh();
    }
  }, [theme, settings.revision, refresh]);

  const value = useMemo<AppData>(
    () => ({ ready, plan, settings, theme, error, refresh, toggleTheme }),
    [ready, plan, settings, theme, error, refresh, toggleTheme],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
