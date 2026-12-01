import { auditSuggestionsRule, bucketMinimumsRule, mpeSlotsRule, specialisationPinsRule, specialisationTargetsRule } from './audit.rules';
import { cslPartsRule, exchangeAllowedRule, exchangeEligibilityRule, exchangeLastSemesterRule, exchangeLimitsRule, fypPartsRule, internshipTermRule } from './special.rules';
import { honoursStandingRule } from './honours.rules';
import { offeringMismatchRule } from './offering-mismatch.rule';
import { requirementChecksRule } from './requirement-checks.rule';
import { prereqReadinessRule } from './prereq-readiness.rule';
import { RuleRegistry } from './RuleRegistry';
import { termAuLoadRule } from './term-au-load.rule';

/** The one place rules are listed. Adding a rule: write its file, add one line here. */
export function createDefaultRegistry(): RuleRegistry {
  return new RuleRegistry().register(termAuLoadRule).register(offeringMismatchRule).register(prereqReadinessRule)
    .register(bucketMinimumsRule)
    .register(mpeSlotsRule)
    .register(auditSuggestionsRule)
    .register(specialisationPinsRule)
    .register(specialisationTargetsRule)
    .register(internshipTermRule)
    .register(cslPartsRule)
    .register(fypPartsRule)
    .register(exchangeLastSemesterRule)
    .register(exchangeAllowedRule)
    .register(exchangeEligibilityRule)
    .register(exchangeLimitsRule)
    .register(honoursStandingRule)
    .register(requirementChecksRule);
}
