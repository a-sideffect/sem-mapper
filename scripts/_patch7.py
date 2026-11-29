def edit(p, a, b):
    s = open(p, encoding='utf8').read()
    assert a in s, (p, a)
    s = s.replace(a, b, 1)
    open(p, 'w', encoding='utf8', newline='\n').write(s)

# ---- A. approved exchange equivalents count as having taken the NTU module (prerequisites) ----
p = 'src/domain/rules/prereq-readiness.rule.ts'
edit(p, "import { orderTerms } from '../plan/termOrder';", "import { withExchangeModules } from '../exchange/effective';\nimport { orderTerms } from '../plan/termOrder';")
edit(p, "    const terms = orderTerms(ctx.plan.terms);\n    const known = new Set<string>(ctx.catalogue.keys());",
        "    // An approved exchange module that is equivalent to an NTU module counts as having taken that module.\n    const ex = withExchangeModules(orderTerms(ctx.plan.terms), ctx.plan, ctx.catalogue);\n    const terms = ex.terms;\n    const known = new Set<string>(ctx.catalogue.keys());")
edit(p, "        if (m.status !== 'planned' || !m.code.trim()) continue;", "        if (m.status !== 'planned' || !m.code.trim() || ex.info.has(m.id)) continue; // exchange hosts have no NTU prerequisites to check")

p = 'src/app/services/PrereqService.ts'
edit(p, "import { orderTerms } from '../../domain/plan/termOrder';", "import { withExchangeModules } from '../../domain/exchange/effective';\nimport { orderTerms } from '../../domain/plan/termOrder';")
edit(p, "    const terms = plan ? orderTerms(plan.terms) : [];\n    const known = new Set(all.map((m) => m.code.toUpperCase()));",
        "    const byCode = new Map(all.map((m) => [m.code.toUpperCase(), m] as const));\n    // Approved exchange modules that are equivalent to an NTU module count as having taken it.\n    const ex = plan ? withExchangeModules(orderTerms(plan.terms), plan, byCode) : null;\n    const terms = ex?.terms ?? [];\n    const isHost = (id: string) => ex?.info.has(id) ?? false;\n    const known = new Set(all.map((m) => m.code.toUpperCase()));")
edit(p, "term.modules.filter((m) => m.code.trim().toUpperCase() === target).map((m) => ({ term, termIndex, m })),\n    );",
        "term.modules.filter((m) => m.code.trim().toUpperCase() === target && !isHost(m.id)).map((m) => ({ term, termIndex, m })),\n    );")
edit(p, "term.modules.filter((m) => m.code.trim().toUpperCase() === u.code.toUpperCase()).map((m) => ({ term, termIndex, m })))[0];",
        "term.modules.filter((m) => m.code.trim().toUpperCase() === u.code.toUpperCase() && !isHost(m.id)).map((m) => ({ term, termIndex, m })))[0];")

# ---- B. MPE slots are guidance; the rule is the number of MPE courses and how many are QA4xxx ----
p = 'src/domain/audit/audit.ts'
s = open(p, encoding='utf8').read()
a = s.index("  for (const slot of assignment.mpeSlots) {")
b = s.index("  for (const m of assignment.modules) {\n    if (m.how === 'unplaced-mpe'")
new = '''  // MPE: the requirement is the number of MPE courses and how many are QA4xxx; the MPE-1..6 labels are only a guide
  // (MPE-1 and MPE-2 may be level 3, and they fill up anyway as the student works toward a specialisation).
  const mpeCount = settings.mpe.count;
  const mpeMinLevel4 = settings.mpe.minLevel4000;
  const emptySlots = assignment.mpeSlots.filter((s) => s.occupant === null);
  const heldSlots = assignment.mpeSlots.filter((s) => s.occupant?.placeholder);
  const filledSlots = assignment.mpeSlots.length - emptySlots.length;
  const level4 = assignment.modules.filter((m) => m.mpeSlot !== null && !m.placeholder && m.level === 4).length;
  if (emptySlots.length > 0) {
    unmet.push({
      kind: 'mpe-slot',
      hard: true,
      bucketId: 'mpe',
      moduleIds: [],
      message: `MPE: ${filledSlots} of ${mpeCount} MPE courses are planned, so ${emptySlots.length} more ${emptySlots.length === 1 ? 'is' : 'are'} needed. At least ${mpeMinLevel4} of the ${mpeCount} must be QA4xxx (${level4} so far).`,
      hint: 'Add MPE courses, at least four of them QA4xxx. The first two may be QA3xxx.',
    });
  }
  if (heldSlots.length > 0) {
    unmet.push({
      kind: 'open-slot',
      hard: false,
      bucketId: 'mpe',
      moduleIds: heldSlots.map((s) => (s.occupant as { moduleId: string }).moduleId),
      message: `${heldSlots.length} MPE place${heldSlots.length === 1 ? ' is' : 's are'} still empty placeholders: pick the courses (at least ${mpeMinLevel4} of the ${mpeCount} must be QA4xxx; the first two may be QA3xxx).`,
    });
  }
'''
s = s[:a] + new + s[b:]
open(p, 'w', encoding='utf8', newline='\n').write(s)

p = 'src/domain/rules/audit.rules.ts'
edit(p, "'All six MPE slots hold a course of an allowed level (at least four at level 4).'", "'The minimum number of MPE courses is planned, at least four of them QA4xxx (MPE-1 and MPE-2 are only a guide).'")
edit(p, "'All MPE slots have a course of an allowed level, or a placeholder waiting for one.'", "'Enough MPE courses are planned, or placeholders are waiting for them.'")
edit(p, "/** MPE needs 6 courses: MPE-1 and MPE-2 at level 3 or 4, MPE-3 to MPE-6 at level 4 (so at least four are QA4xxx). */", "/** MPE needs 6 courses with at least four at QA4xxx. The MPE-1..6 labels are only a guide: MPE-1 and MPE-2 may be level 3. */")

p = 'src/ui/features/AuditPage.tsx'
edit(p, "<h2>MPE slots</h2>", "<h2>MPEs</h2>")
edit(p, "Six MPEs: MPE-1 and MPE-2 can be QA3xxx or QA4xxx; MPE-3 to MPE-6 must be QA4xxx (so at least four are QA4xxx). Extra MPEs count as BDE once all six slots are filled.",
        "To graduate you need six MPE courses with at least four of them QA4xxx. The slot labels below are only a guide (the first two may be QA3xxx), and they fill up on their own as you work toward a specialisation. Extra MPEs count as BDE once all six are filled.")
edit(p, "<thead><tr><th>Slot</th><th>Takes</th><th>Course</th><th>Status</th></tr></thead>", "<thead><tr><th>Guide</th><th>Usually</th><th>Course</th><th>Status</th></tr></thead>")
