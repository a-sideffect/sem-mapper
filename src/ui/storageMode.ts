/**
 * Where the app keeps its data:
 * - 'server': the local Node server writes JSON files to data/ (npm start / npm run dev on your own computer).
 * - 'browser': the visitor's own browser (IndexedDB). Used when the app is hosted as static files, e.g. on Vercel,
 *   where there is no server: the data never leaves the visitor's device.
 */
export type StorageMode = 'server' | 'browser';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** `override` is the build-time VITE_STORAGE value; without one, the local server is used only on this computer's own address. */
export function chooseStorageMode(hostname: string, override?: string): StorageMode {
  if (override === 'server' || override === 'browser') return override;
  return LOCAL_HOSTS.has(hostname) ? 'server' : 'browser';
}
