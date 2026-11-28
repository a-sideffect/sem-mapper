// Pure domain code: no React, Node, DOM or fs imports allowed in src/domain.

export interface HasAU {
  au: number;
}

/** Sum of academic units over a list of modules. Non-finite values count as 0. */
export function totalAU(modules: readonly HasAU[]): number {
  return modules.reduce((sum, m) => sum + (Number.isFinite(m.au) ? m.au : 0), 0);
}
