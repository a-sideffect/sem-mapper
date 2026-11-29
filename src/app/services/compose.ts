import type { Programme } from '../../domain/model';
import type { CatalogueSource } from '../ports/CatalogueSource';
import type { Clock } from '../ports/Clock';
import type { IdGenerator } from '../ports/IdGenerator';
import type { PdfTextExtractor } from '../ports/PdfTextExtractor';
import type { Repository } from '../ports/Repository';
import { GpaService } from './GpaService';
import { ImportService } from './ImportService';
import { PlanService } from './PlanService';
import { SettingsService } from './SettingsService';

export interface ServiceDeps {
  repo: Repository;
  catalogue: CatalogueSource;
  programme: Programme;
  clock: Clock;
  ids: IdGenerator;
  pdf?: PdfTextExtractor;
}

export interface Services {
  programme: Programme;
  catalogue: CatalogueSource;
  plans: PlanService;
  settings: SettingsService;
  gpa: GpaService;
  imports: ImportService;
}

/** The single place services are wired together. Used by the browser entry point and by tests. */
export function composeServices(deps: ServiceDeps): Services {
  const plans = new PlanService(deps.repo);
  return {
    programme: deps.programme,
    catalogue: deps.catalogue,
    plans,
    settings: new SettingsService(deps.repo, deps.programme),
    gpa: new GpaService(plans),
    imports: new ImportService({
      repo: deps.repo,
      programme: deps.programme,
      catalogue: deps.catalogue,
      clock: deps.clock,
      ids: deps.ids,
      ...(deps.pdf ? { pdf: deps.pdf } : {}),
    }),
  };
}
