import type { ModuleDef, Plan } from '../../domain/model';

/** A source of module definitions. Now: built-in data file and manual entry. Later: xlsx import. */
export interface CatalogueSource {
  readonly id: string;
  load(): Promise<ModuleDef[]>;
  /** Optional plan-scoped load (e.g. PlanCatalogue overlays `plan.manualModules` over built-in data). */
  forPlan?(plan: Plan | null): Promise<ModuleDef[]>;
}

/** Loads the catalogue for a specific plan when the source supports it, falling back to `load()`. */
export function loadCatalogueForPlan(source: CatalogueSource, plan: Plan | null): Promise<ModuleDef[]> {
  return source.forPlan ? source.forPlan(plan) : source.load();
}

/**
 * Merges sources in priority order: when two sources define the same module code, the EARLIER source
 * in the list wins (put manual entries first so they can override built-in data).
 */
export class CompositeCatalogueSource implements CatalogueSource {
  readonly id = 'composite';
  constructor(private readonly sources: readonly CatalogueSource[]) {}

  async load(): Promise<ModuleDef[]> {
    const merged = new Map<string, ModuleDef>();
    for (const source of this.sources) {
      for (const mod of await source.load()) {
        const key = mod.code.toUpperCase();
        if (!merged.has(key)) merged.set(key, mod);
      }
    }
    return [...merged.values()];
  }
}

/** Manual entries come from the user's plan; `getManual` is called on every load so edits show up immediately. */
export class ManualCatalogueSource implements CatalogueSource {
  readonly id = 'manual';
  constructor(private readonly getManual: () => readonly ModuleDef[] | Promise<readonly ModuleDef[]>) {}

  async load(): Promise<ModuleDef[]> {
    return (await this.getManual()).map((m) => ({ ...m, source: 'manual' as const }));
  }
}

/** Wraps an in-memory list (used for the built-in data file, which is bundled as JSON). */
export class StaticCatalogueSource implements CatalogueSource {
  constructor(
    readonly id: string,
    private readonly modules: readonly ModuleDef[],
  ) {}

  async load(): Promise<ModuleDef[]> {
    return this.modules.map((m) => ({ ...m }));
  }
}

/**
 * Catalogue scoped to a plan: overlays a plan's own manual modules on top of the built-in catalogue.
 * Also implements CatalogueSource by falling back to the saved main plan for callers without a plan in hand.
 */
export class PlanCatalogue implements CatalogueSource {
  readonly id = 'plan-catalogue';

  constructor(
    private readonly base: CatalogueSource,
    private readonly loadPlan: () => Promise<Plan | null>,
  ) {}

  /** Catalogue for an explicit plan: its own manual modules win over built-in data. */
  async forPlan(plan: Plan | null): Promise<ModuleDef[]> {
    return new CompositeCatalogueSource([
      new ManualCatalogueSource(() => plan?.manualModules ?? []),
      this.base,
    ]).load();
  }

  /** Legacy CatalogueSource behaviour (saved main plan), for UI callers with no plan in hand. */
  async load(): Promise<ModuleDef[]> {
    return this.forPlan(await this.loadPlan());
  }
}
