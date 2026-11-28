import type { ModuleDef } from '../../domain/model';

/** A source of module definitions. Now: built-in data file and manual entry. Later: xlsx import. */
export interface CatalogueSource {
  readonly id: string;
  load(): Promise<ModuleDef[]>;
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
        if (!merged.has(mod.code)) merged.set(mod.code, mod);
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
