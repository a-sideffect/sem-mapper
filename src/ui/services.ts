import { composeServices } from '../app/services/compose';
import { StaticCatalogueSource } from '../app/ports/CatalogueSource';
import { PdfJsTextExtractor } from '../infra/pdf/PdfJsTextExtractor';
import { RandomIdGenerator, systemClock } from '../infra/system/system';
import { activeProgramme, repo } from './bootstrap';

const active = activeProgramme();

/** Composition root for the browser: storage goes over HTTP to the local server; the programme was chosen at start-up. */
export const services = composeServices({
  repo,
  catalogue: new StaticCatalogueSource(`programme:${active.record.id}`, active.modules),
  programme: active.programme,
  clock: systemClock,
  ids: new RandomIdGenerator(),
  pdf: new PdfJsTextExtractor(),
});
export const programme = services.programme;
