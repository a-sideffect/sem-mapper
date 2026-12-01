import type { Programme } from '../../domain/model';
import { CompositeCatalogueSource, ManualCatalogueSource, type CatalogueSource } from '../ports/CatalogueSource';
import type { Clock } from '../ports/Clock';
import type { IdGenerator } from '../ports/IdGenerator';
import type { PdfTextExtractor } from '../ports/PdfTextExtractor';
import type { Repository } from '../ports/Repository';
import { AuditService } from './AuditService';
import { GpaService } from './GpaService';
import { GraduationService } from './GraduationService';
import { ImportService } from './ImportService';
import { PlanService } from './PlanService';
import { PlannerService } from './PlannerService';
import { PrereqService } from './PrereqService';
import { ScenarioService } from './ScenarioService';
import { SuggestService } from './SuggestService';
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
  planner: PlannerService;
  prereqs: PrereqService;
  audit: AuditService;
  graduation: GraduationService;
  scenarios: ScenarioService;
  suggest: SuggestService;
  imports: ImportService;
}

/** The single place services are wired together. Used by the browser entry point and by tests. */
export function composeServices(deps: ServiceDeps): Services {
  const plans = new PlanService(deps.repo);
  const settings = new SettingsService(deps.repo, deps.programme);
  // The catalogue the app works with: the student's hand-typed modules first (they win on a clash), then the built-in data.
  const catalogue = new CompositeCatalogueSource([
    new ManualCatalogueSource(async () => (await plans.load())?.plan.manualModules ?? []),
    deps.catalogue,
  ]);
  const audit = new AuditService({ plans, programme: deps.programme, catalogue });
  const graduation = new GraduationService({ programme: deps.programme, catalogue, clock: deps.clock });
  return {
    programme: deps.programme,
    catalogue,
    plans,
    settings,
    gpa: new GpaService(plans),
    planner: new PlannerService({ plans, settings, programme: deps.programme, programmeModules: deps.catalogue, catalogue, ids: deps.ids }),
    prereqs: new PrereqService(catalogue),
    audit,
    graduation,
    scenarios: new ScenarioService({ repo: deps.repo, plans, programme: deps.programme, ids: deps.ids, audit, graduation }),
    suggest: new SuggestService({ plans, programme: deps.programme, catalogue, ids: deps.ids, audit }),
    imports: new ImportService({
      repo: deps.repo,
      programme: deps.programme,
      catalogue,
      clock: deps.clock,
      ids: deps.ids,
      ...(deps.pdf ? { pdf: deps.pdf } : {}),
    }),
  };
}
