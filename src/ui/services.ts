import { composeServices } from '../app/services/compose';
import { HttpRepository } from '../infra/http/HttpRepository';
import { builtInCatalogueSource, builtInProgramme } from '../infra/builtin/ce2025';

/** Composition root for the browser: storage goes over HTTP to the local server. */
export const services = composeServices(new HttpRepository(), builtInCatalogueSource());
export const programme = builtInProgramme;
