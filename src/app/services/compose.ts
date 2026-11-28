import type { CatalogueSource } from '../ports/CatalogueSource';
import type { Repository } from '../ports/Repository';
import { ImportService } from './ImportService';
import { PlanService } from './PlanService';

export interface Services {
  plans: PlanService;
  imports: ImportService;
  catalogue: CatalogueSource;
}

/** The single place services are wired together. Used by the browser entry point and by tests. */
export function composeServices(repo: Repository, catalogue: CatalogueSource): Services {
  return {
    plans: new PlanService(repo),
    imports: new ImportService(repo),
    catalogue,
  };
}
