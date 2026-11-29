import { composeServices } from '../app/services/compose';
import { HttpRepository } from '../infra/http/HttpRepository';
import { builtInCatalogueSource, builtInProgramme } from '../infra/builtin/ce2025';
import { PdfJsTextExtractor } from '../infra/pdf/PdfJsTextExtractor';
import { RandomIdGenerator, systemClock } from '../infra/system/system';

/** Composition root for the browser: storage goes over HTTP to the local server. */
export const services = composeServices({
  repo: new HttpRepository(),
  catalogue: builtInCatalogueSource(),
  programme: builtInProgramme,
  clock: systemClock,
  ids: new RandomIdGenerator(),
  pdf: new PdfJsTextExtractor(),
});
export const programme = services.programme;
