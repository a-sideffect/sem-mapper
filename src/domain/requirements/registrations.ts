import { TemplateRegistry } from './TemplateRegistry';
import { awardTemplate } from './templates/award';
import { alternativePathsTemplate, pickNFromTemplate, spillTemplate } from './templates/choice';
import { minAUTemplate, minCountTemplate, slotCountTemplate } from './templates/counting';
import { distinctionTemplate, honoursBandTemplate } from './templates/honours';
import { termConstraintTemplate } from './templates/termConstraint';

/** The one place templates are listed. A new template is a new file under templates/ and one line here. */
export function createDefaultTemplateRegistry(): TemplateRegistry {
  const r = new TemplateRegistry();
  r.register(minAUTemplate);
  r.register(minCountTemplate);
  r.register(slotCountTemplate);
  r.register(pickNFromTemplate);
  r.register(alternativePathsTemplate);
  r.register(spillTemplate);
  r.register(awardTemplate);
  r.register(termConstraintTemplate);
  r.register(honoursBandTemplate);
  r.register(distinctionTemplate);
  return r;
}
