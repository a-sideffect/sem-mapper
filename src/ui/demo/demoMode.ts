/** The demo runs at ?demo (e.g. https://…/?demo). Its data lives in its own browser database, apart from the student's own plan. */
export const DEMO_DB = 'sem-mapper-demo';

export function isDemoUrl(search: string): boolean {
  return new URLSearchParams(search).has('demo');
}

/** Opens the demo in this tab. */
export function enterDemo(): void {
  window.location.assign(`${window.location.pathname}?demo`);
}

/** Back to the student's own plan. */
export function leaveDemo(): void {
  window.location.assign(window.location.pathname);
}
