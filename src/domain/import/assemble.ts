import type { BucketDef, ModuleDef, ModuleType, OfferingFlag, Programme, RegularSlot, SlotDef, TemplateItem, TermTemplate, TypeMapping } from '../model';
import { flattenBuckets, isModuleType, isRegularSlot } from '../model';
import { levelOfCode } from '../plan/moduleInput';
import type { RequirementInstance } from '../requirements/types';
import type { AuValue, ImportDraft, Locator, ScheduleRow } from './draft';
import type { CompiledProfile } from './profile';
import { matchesAny } from './profile';
import { slugify } from './text';

/**
 * Turns import drafts (a schedule document and, optionally, MPE/specialisation lists) into one programme definition and module
 * list, ready to be saved as a version. Everything that is a judgement, not a fact in a table, is returned as a ReviewItem with
 * its default (a "-" AU, a "(Only for CSC)" note, an unknown type, where CSL's AU count), and every requirement is returned as
 * a suggestion that says why, so the student can accept or change it. Nothing here is saved.
 */

export type DashChoice = 'conditional' | 'zero' | 'skip';

export interface ReviewDecisions {
  /** How to treat a "-" AU, by the row's source location ("U25_CE!H26"). */
  dash?: Record<string, DashChoice>;
  /** By module code: whether a "(Only for X)" note on a list entry applies to this programme. */
  restriction?: Record<string, 'apply' | 'ignore'>;
  /** By type label as written: the type and bucket to use for a label the profile does not know. */
  types?: Record<string, { type: ModuleType; bucketId: string | null }>;
  /** Which part of CSL carries its AU. Defaults to the profile (your rule). */
  cslCountedInPart?: number;
  /** Typed by the student when the document does not say (or the importer cannot read) its cohort or its programme. */
  cohort?: string;
  name?: string;
}

/** "AY2026", "2026" or "AY2026-27" as typed, to the form documents give ("AY2026"); null when it is not a year. */
export function readCohort(text: string | undefined): string | null {
  const m = /^(?:AY)?\s*(20\d{2})(?:\s*[-/]\s*(?:20)?\d{2})?$/i.exec((text ?? '').trim());
  return m ? `AY${m[1]}` : null;
}

export interface ReviewItem {
  id: string;
  kind: 'dash' | 'restriction' | 'unknown-type' | 'csl-part' | 'schedule';
  message: string;
  at?: Locator;
  options: { value: string; label: string }[];
  /** The default or the student's decision. */
  chosen: string;
}

export interface RequirementSuggestion {
  id: string;
  instance: RequirementInstance;
  /** document: read from a table; profile: from the student's own rules for this kind of programme, to be confirmed. */
  basis: 'document' | 'profile';
  why: string;
  /** Lines of the document's notes that talk about the same thing, to read next to the suggestion. */
  sentences: string[];
}

export interface AssembleInput {
  drafts: readonly ImportDraft[];
  profile: CompiledProfile;
  decisions?: ReviewDecisions;
  /** Suggestion ids to include; null or absent includes all. */
  accepted?: ReadonlySet<string> | null;
}

export interface Assembled {
  programme: Programme | null;
  modules: ModuleDef[];
  suggestions: RequirementSuggestion[];
  items: ReviewItem[];
  /** Why no programme could be made (no schedule, no cohort...). */
  problems: string[];
}

const PROGRAMME_SCHEMA = 2;
const shortHash = (s: string): string => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7).toString(36).padStart(7, '0').slice(-6);
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const num = (v: AuValue | null | undefined): number => (v?.kind === 'number' ? v.amount : v?.kind === 'alternatives' ? Math.min(...v.amounts) : 0);
/** A module's own title: no part number, and no footnote star. */
const stripPart = (t: string) => t.replace(/\s*\*+\s*$/, '').replace(/\s*\(\s*part\s*\d+\s*\)\s*$/i, '').replace(/\s*-\s*part\s*\d+\s*$/i, '').trim();

function bucketTree(d: ImportDraft): BucketDef[] {
  const bs = d.summary?.buckets ?? [];
  const make = (b: (typeof bs)[number]): BucketDef => {
    const kids = bs.filter((k) => k.parentId === b.id).map(make);
    return { id: b.id, label: b.label, requiredAU: num(b.required), ...(kids.length > 0 ? { children: kids } : {}) };
  };
  return bs.filter((b) => b.parentId === null).map(make);
}

const flatBuckets = flattenBuckets;

/** Levels (thousands digits) a list of code patterns allows: ["SC3xxx", "SC4xxx"] gives [3, 4]. */
function levelsOf(patterns: readonly string[]): number[] | undefined {
  const ls = patterns.map((p) => /^[A-Za-z]+(\d)/.exec(p)?.[1]).filter((d): d is string => d !== undefined).map(Number);
  return ls.length === patterns.length && ls.length > 0 ? [...new Set(ls)].sort() : undefined;
}

export function assembleProgramme(input: AssembleInput): Assembled {
  const { drafts, profile } = input;
  const decisions = input.decisions ?? {};
  const items: ReviewItem[] = [];
  const problems: string[] = [];
  const out = (programme: Programme | null, modules: ModuleDef[] = [], suggestions: RequirementSuggestion[] = []): Assembled => ({ programme, modules, suggestions, items, problems });

  const schedules = drafts.filter((d) => d.semesters.length > 0);
  const schedule = schedules[0];
  if (!schedule) {
    problems.push('None of the files has a recommended schedule (YEAR n SEMESTER n tables), so there is nothing to build a programme from.');
    return out(null);
  }
  if (schedules.length > 1) {
    items.push({ id: 'schedule:many', kind: 'schedule', message: `${schedules.length} files have a schedule. The first (${schedule.file}) is used; import the others as separate programmes or as a new version.`, options: [], chosen: 'first' });
  }
  const code = schedule.meta.code ?? drafts.find((d) => d.meta.code)?.meta.code ?? null;
  const cohort = schedule.meta.cohort ?? drafts.find((d) => d.meta.cohort)?.meta.cohort ?? readCohort(decisions.cohort);
  if (!cohort) problems.push('The cohort (for example AY2025) cannot be found in the file or its sheet name. Type it in to continue.');
  const title = schedule.meta.name ?? (decisions.name?.trim() || null);
  if (!code && !title) problems.push('The programme cannot be named: the file has no "CURRICULUM FOR ..." title and its sheet name has no programme code. Type its name to continue.');
  if (!cohort || (!code && !title)) return out(null);
  const name = title ?? (code as string);
  const cohortSlug = slugify(cohort);
  const maxPrefix = Math.max(1, 64 - (cohortSlug ? cohortSlug.length + 1 : 0));
  const slug = slugify(code ?? name);
  // a long title is cut to fit, with a mark of the whole title: variants of one degree often differ only in their last words
  const mark = slug.length > maxPrefix ? `-${shortHash(slug)}` : '';
  const prefix = `${slug.slice(0, maxPrefix - mark.length).replace(/-+$/, '')}${mark}` || 'programme';
  const id = cohortSlug ? `${prefix}-${cohortSlug}` : prefix.slice(0, 64);

  // ---- buckets and types -------------------------------------------------------------------------------------------------
  let buckets = bucketTree(schedule);
  if (buckets.length === 0) {
    problems.push('The AU summary table was not found, so the bucket minimums are unknown.');
    buckets = [];
  }
  const leafIds = new Set(flatBuckets(buckets).map((b) => b.id));
  const typeMap: Record<string, TypeMapping> = {};

  // ---- the schedule: template, slots and modules -------------------------------------------------------------------------
  const template: TermTemplate[] = [];
  const slots: SlotDef[] = [];
  const modules = new Map<string, ModuleDef & { partSet: Set<number> }>();
  const rowsByRole: { code: string; row: ScheduleRow; slot: RegularSlot }[] = [];
  // a document with one CSL row has only a part 1, whatever the profile's usual part is
  const cslParts = Math.max(1, ...schedule.semesters.flatMap((s) => s.rows.map((r) => (r.slot?.kind === 'csl' ? (r.slot.part ?? 1) : 1))));
  const cslDefault = Math.min(cslParts, decisions.cslCountedInPart ?? profile.data.requirementDefaults.cslCountedInPart);
  for (const s of schedule.semesters) {
    const slot = `Y${s.year}S${s.semester}`;
    if (!isRegularSlot(slot)) {
      problems.push(`${slot} is not a semester this app has (Year 1 to 4, Semester 1 or 2); it was left out.`);
      continue;
    }
    const tpl: TemplateItem[] = [];
    for (const r of s.rows) {
      let au = r.au.kind === 'number' ? r.au.amount : r.au.kind === 'alternatives' ? Math.min(...r.au.amounts) : 0;
      if (r.au.kind === 'dash') {
        const def: DashChoice = r.conditional ? 'conditional' : 'zero';
        const choice = decisions.dash?.[r.at.where] ?? def;
        items.push({
          id: `dash:${r.at.where}`,
          kind: 'dash',
          message: `${r.code || r.codeRaw || r.title} has "-" for its AU. ${r.conditional ? 'Its remark says it is for some students only.' : r.slot?.kind === 'csl' ? 'It looks like a later part of CSL, whose AU count in another part.' : 'It can mean 0 AU or a conditional module.'}`,
          at: r.at,
          options: [
            { value: 'conditional', label: 'Conditional module: leave it out of the schedule' },
            { value: 'zero', label: '0 AU: keep it in the schedule' },
            { value: 'skip', label: 'Ignore this row' },
          ],
          chosen: choice,
        });
        if (choice === 'conditional' || choice === 'skip') continue;
        au = 0;
      } else if (r.conditional) continue;

      let type = r.type;
      let bucketId = r.bucketId;
      if (type === null) {
        const decided = decisions.types?.[r.typeRaw];
        items.push({
          id: `unknown-type:${r.typeRaw}`,
          kind: 'unknown-type',
          message: `The type "${r.typeRaw}" is not one the profile knows (${r.code || r.title}).`,
          at: r.at,
          options: [...leafIds].map((b) => ({ value: b, label: `Count it in ${b}` })),
          chosen: decided?.bucketId ?? '',
        });
        if (decided) {
          type = decided.type;
          bucketId = decided.bucketId;
        } else type = 'General';
      }
      if (r.typeRaw !== '' && type !== null && isModuleType(type)) typeMap[r.typeRaw] ??= { type, bucketId: bucketId ?? '' };

      if (r.slot) {
        const sl = r.slot;
        const slotBucket = bucketId ?? '';
        // a BDE place that names its course (a second major's module with no code yet) keeps that name
        const slotRemark = r.remark ?? (sl.kind === 'bde' && r.title !== '' && !/elective/i.test(r.title) ? r.title : null);
        slots.push({ id: sl.id, kind: sl.kind, bucketId: slotBucket, au, termSlot: slot, ...(sl.part !== undefined ? { part: sl.part } : {}), ...(levelsOf(sl.codePatterns) ? { allowedLevels: levelsOf(sl.codePatterns) as number[] } : {}), ...(sl.codePatterns.length > 0 ? { codePatterns: sl.codePatterns } : {}), ...(r.prereq.kind !== 'none' ? { prereq: r.prereqRaw } : {}), ...(slotRemark ? { remark: slotRemark } : {}) });
        tpl.push(sl.kind === 'mpe' ? { kind: 'mpe-slot', slotId: sl.id, au } : sl.kind === 'bde' ? { kind: 'bde-slot', au } : { kind: 'csl', part: sl.part ?? 1, au });
        continue;
      }
      if (r.code === '') continue;
      tpl.push({ kind: 'module', code: r.code, au, ...(r.part !== null ? { part: r.part } : {}) });
      const m = modules.get(r.code) ?? {
        code: r.code,
        title: stripPart(r.title),
        au: 0,
        type: (type !== null && isModuleType(type) ? type : 'General') as ModuleType,
        bucketId,
        sheetType: r.typeRaw || null,
        level: levelOfCode(r.code),
        offering: { s1: 'unknown' as OfferingFlag, s2: 'unknown' as OfferingFlag },
        prereq: { raw: r.prereq.kind === 'none' ? '' : r.prereqRaw },
        mpeList: false,
        specialisations: [] as string[],
        source: 'schedule' as const,
        partSet: new Set<number>(),
      };
      m.au += au;
      if (r.part !== null) m.partSet.add(r.part);
      modules.set(r.code, m);
      rowsByRole.push({ code: r.code, row: r, slot });
    }
    if (tpl.length > 0) template.push({ slot, items: tpl });
  }
  for (const m of modules.values()) if (m.partSet.size > 1) m.parts = m.partSet.size;

  // the type table must be able to name the MPE bucket even when no row of the schedule is a plain "MPE"
  const mpeRule = profile.types.find((t) => t.rule.type === 'MPE' && !t.rule.slotKind && !t.rule.compulsory);
  if (mpeRule && !Object.values(typeMap).some((t) => t.type === 'MPE')) typeMap.MPE = { type: 'MPE', bucketId: mpeRule.rule.bucket };

  // ---- lists: specialisations and the MPE list ---------------------------------------------------------------------------
  const specialisations: Programme['specialisations'] = [];
  const awardLists: { id: string; name: string; codes: string[] }[] = [];
  for (const d of drafts) {
    for (const l of d.lists) {
      const isAward = !matchesAny(l.name, profile.nonAwardLists);
      const codes: string[] = [];
      for (const e of l.entries) {
        if (e.code === '') continue;
        if (e.restrictedTo.length > 0) {
          const applies = code !== null && e.restrictedTo.includes(code.toUpperCase());
          const choice = decisions.restriction?.[e.code] ?? (applies ? 'apply' : 'ignore');
          items.push({
            id: `restriction:${e.code}`,
            kind: 'restriction',
            message: `${e.code} is listed as "Only for ${e.restrictedTo.join(', ')}"${applies ? '' : `, and this programme is ${code ?? name}`}.`,
            at: e.at,
            options: [{ value: 'apply', label: 'Use this list entry for this programme' }, { value: 'ignore', label: 'Ignore this list entry for this programme' }],
            chosen: choice,
          });
          if (choice === 'ignore') {
            // the entry is not an MPE for this programme, but it still tells when the schedule's own module is offered
            const own = modules.get(e.code);
            if (own && own.offering.s1 === 'unknown' && own.offering.s2 === 'unknown') own.offering = { s1: e.offering.s1, s2: e.offering.s2 };
            continue;
          }
        }
        if (codes.includes(e.code)) continue;
        codes.push(e.code);
        const existing = modules.get(e.code);
        const offering = { s1: e.offering.s1, s2: e.offering.s2 };
        if (existing) {
          existing.mpeList = true;
          if (existing.offering.s1 === 'unknown' && existing.offering.s2 === 'unknown') existing.offering = offering;
          if (isAward && !existing.specialisations.includes(l.id)) existing.specialisations.push(l.id);
          continue;
        }
        modules.set(e.code, {
          code: e.code,
          title: e.title,
          au: num(e.au),
          type: 'MPE',
          bucketId: mpeRule?.rule.bucket ?? null,
          sheetType: null,
          level: levelOfCode(e.code),
          offering,
          prereq: { raw: e.prereq.kind === 'none' ? '' : e.prereqRaw.replace(profile.restrictionNote, '').replace(/\s+/g, ' ').trim() },
          mpeList: true,
          specialisations: isAward ? [l.id] : [],
          source: 'mpe-list',
          partSet: new Set<number>(),
        });
      }
      if (isAward) {
        specialisations.push({ id: l.id, name: l.name, moduleCodes: codes });
        awardLists.push({ id: l.id, name: l.name, codes });
      }
    }
  }

  // ---- requirements, as suggestions --------------------------------------------------------------------------------------
  const suggestions: RequirementSuggestion[] = [];
  const noteLines = (re: RegExp): string[] => drafts.flatMap((d) => d.notes.flatMap((n) => n.lines.map((l) => l.text))).filter((t) => re.test(t));
  const suggest = (id: string, instance: Omit<RequirementInstance, 'id'>, basis: RequirementSuggestion['basis'], why: string, sentences: string[] = []) =>
    suggestions.push({ id, instance: { id, ...instance }, basis, why, sentences });
  const amount = (id: string, label: string, bucket: string, v: AuValue | null | undefined, why: string) => {
    if (v?.kind === 'alternatives') {
      suggest(
        id,
        {
          template: 'alternativePaths',
          label,
          params: { paths: v.amounts.map((n, i) => ({ id: `${id}-path-${i + 1}`, label: `${n} AU`, requirements: [{ id: `${id}-path-${i + 1}-min`, template: 'minAU', params: { bucket, n } }] })) },
        },
        'document',
        `${why} The document gives alternatives (${v.raw}); edit what each path means in the requirements.`,
        noteLines(/instead|alternativ|choose to|may choose/i),
      );
    } else if (v?.kind === 'number') suggest(id, { template: 'minAU', label, params: { bucket, n: v.amount } }, 'document', why);
  };
  amount('total', 'Total', '*', schedule.summary?.totalRow?.values.total ?? schedule.grandTotal?.value, 'The total AU of the programme (the summary table and the grand total).');
  for (const b of flatBuckets(buckets)) {
    const sum = schedule.summary?.buckets.find((x) => x.id === b.id)?.required;
    amount(`bucket-${b.id}`, b.label, b.id, sum, `The minimum AU in ${b.label} (the summary table's TOTAL row).`);
  }

  const mpeSlots = slots.filter((s) => s.kind === 'mpe');
  const sb = mpeSlots[0]?.bucketId;
  if (sb && mpeSlots.length > 0) {
    suggest('mpe-count', { template: 'slotCount', label: 'MPE courses', params: { bucket: sb, n: mpeSlots.length } }, 'document', `${mpeSlots.length} MPE places in the schedule (and the MPE structure table).`, noteLines(/MPE|major prescribed/i).slice(0, 2));
    const union = [...new Set(mpeSlots.flatMap((s) => s.codePatterns ?? []))];
    const groups = new Map<string, { patterns: string[]; n: number }>();
    for (const s of mpeSlots) {
      const p = [...(s.codePatterns ?? [])].sort();
      if (p.length === 0 || p.length >= union.length) continue;
      const k = p.join('/');
      groups.set(k, { patterns: p, n: (groups.get(k)?.n ?? 0) + 1 });
    }
    for (const [k, g] of groups) {
      suggest(`mpe-level-${slugify(k)}`, { template: 'minCount', label: `MPE courses at ${k}`, params: { bucket: sb, codePattern: k, n: g.n } }, 'document', `${g.n} of the ${mpeSlots.length} MPE places only take ${k}.`, noteLines(new RegExp(escapeRegex(k), 'i')).slice(0, 2));
    }
    const bde = flatBuckets(buckets).find((b) => Object.values(typeMap).some((t) => t.type === 'BDE' && t.bucketId === b.id));
    // extra MPEs are not moved to BDE when the MPE minimum is itself a choice (the longer way takes extra MPEs in MPE)
    const mpeIsChoice = suggestions.some((x) => x.instance.template === 'alternativePaths' && JSON.stringify(x.instance.params).includes(`"bucket":"${sb}"`));
    if (bde && !mpeIsChoice) suggest('mpe-spill', { template: 'spill', label: 'Extra MPEs count as BDE', params: { fromBucket: sb, toBucket: bde.id, whenSatisfied: 'mpe-count' } }, 'profile', 'Your rule: MPE courses beyond the required number count as BDE.');
  }

  if (awardLists.length > 0) {
    const d = profile.data.requirementDefaults.award;
    suggest(
      'specialisations',
      { template: 'award', label: 'Specialisations', params: { lists: awardLists, minCourses: d.minCourses, minAU: d.minAU, maxAwards: d.maxAwards, noDoubleCount: d.noDoubleCount, maxPassFailPerList: d.maxPassFailPerList, maxGenericPerList: d.maxGenericPerList, maxGenericTotal: d.maxGenericTotal, countedBuckets: d.countedBuckets.filter((b) => leafIds.has(b)) } },
      'profile',
      `The lists are read from the files. The limits (${d.minCourses} courses, ${d.minAU} AU, at most ${d.maxAwards}, exchange limits) are your rules; confirm them against the notes.`,
      noteLines(/specialisation/i),
    );
  }

  const asRole = (res: RegExp[]) => rowsByRole.find((r) => r.row.title && matchesAny(r.row.title, res));
  const intern = asRole(profile.roles.internship);
  if (intern) {
    const d = profile.data.requirementDefaults.internship;
    suggest('internship', { template: 'termConstraint', label: 'Professional internship', params: { kind: 'exclusive-term', name: 'the internship', code: intern.code, requireLetterGrade: d.requireLetterGrade, allowedTermKinds: d.allowedTermKinds } }, 'profile', `${intern.code} is the internship (found by its title). Its semester holds only the internship and it is letter-graded (your rule).`);
  }
  const cslSlots = slots.filter((s) => s.kind === 'csl');
  if (cslSlots.length > 0) {
    const parts = cslParts;
    const total = cslSlots.reduce((a, s) => a + s.au, 0);
    const docPart = cslSlots.reduce((best, s) => (s.au > best.au ? s : best), cslSlots[0] as SlotDef).part ?? 1;
    const cslBucket = cslSlots[0]?.bucketId ?? '';
    suggest('csl', { template: 'termConstraint', label: 'Care, Serve, Learn', params: { kind: 'consecutive-parts', name: 'CSL', bucket: cslBucket, partCount: parts, totalAU: total, countedInPart: cslDefault, forbiddenModes: ['internship', 'exchange'], regularOnly: true } }, 'profile', `CSL has ${parts} parts in consecutive regular semesters, outside internship and exchange semesters; all ${total} AU count in part ${cslDefault} (your rule).`);
    items.push({
      id: 'csl-part',
      kind: 'csl-part',
      message: docPart === cslDefault ? `The document counts CSL's ${total} AU in part ${docPart}, as your programme setting does.` : `The document counts CSL's ${total} AU in part ${docPart}, but your programme setting is part ${cslDefault}. Choose which to use.`,
      options: Array.from({ length: parts }, (_, i) => ({ value: String(i + 1), label: `Part ${i + 1}` })),
      chosen: String(cslDefault),
    });
  }
  const ne = profile.data.requirementDefaults.noExchange;
  if (ne) {
    // every bucket that holds modules of these types (and the group above it, which holds a module whose part is not known), and the modules found by title
    const barred = flatBuckets(buckets).filter((b) => Object.values(typeMap).some((t) => ne.types.includes(t.type) && t.bucketId === b.id));
    const groups = flatBuckets(buckets).filter((g) => (g.children ?? []).some((k) => barred.some((b) => b.id === k.id)));
    const ids = [...new Set([...barred, ...groups].map((b) => b.id))];
    const codes = [...new Set(rowsByRole.filter((r) => r.row.title && matchesAny(r.row.title, profile.noExchangeTitles)).map((r) => r.code))];
    if (ids.length > 0 || codes.length > 0) {
      const what = [...(ids.length > 0 ? [barred.map((b) => b.label).join(', ')] : []), ...codes];
      suggest('no-exchange', { template: 'termConstraint', label: 'Not on exchange', params: { kind: 'no-exchange', buckets: ids, codes } }, 'profile', `Your rule: ${what.join(' and ')} cannot be done on exchange (a warning if planned in an exchange semester or mapped from an exchange module). Confirm it.`);
    }
  }
  const fyp = asRole(profile.roles.fyp);
  if (fyp) {
    const parts = rowsByRole.filter((r) => r.code === fyp.code).sort((a, b) => (a.row.part ?? 1) - (b.row.part ?? 1));
    suggest('fyp', { template: 'termConstraint', label: 'Final year project', params: { kind: 'fixed-slots', code: fyp.code, parts: parts.map((p) => ({ slot: p.slot, au: p.row.au.kind === 'number' ? p.row.au.amount : 0 })) } }, 'document', `${fyp.code} has ${parts.length} part${parts.length === 1 ? '' : 's'} in the semesters the schedule gives.`);
  }
  const rd = profile.data.requirementDefaults;
  suggest('honours-bands', { template: 'honoursBand', label: 'Honours', params: { bands: rd.honoursBands } }, 'profile', 'The honours classes and their minimum CGPA are the ones you confirmed.', noteLines(/distinction|honours/i));
  if (fyp) suggest('distinction', { template: 'distinction', label: 'Highest Distinction', params: { minCGPA: rd.distinction.minCGPA, moduleCode: fyp.code, minGrade: rd.distinction.minGrade } }, 'profile', `Highest Distinction needs CGPA ${rd.distinction.minCGPA} and ${fyp.code} at ${rd.distinction.minGrade} (your rule; the document's notes may say the same).`, noteLines(/distinction/i));

  // A choice of two figures is labelled only when the document's own numbers say what differs: the final year project's AU against
  // some number of extra MPE places (CSC: 135 AU with the 8 AU project, 136 AU with 3 extra MPEs of 3 AU).
  const fypAU = fyp ? rowsByRole.filter((r) => r.code === fyp.code).reduce((a, r) => a + (r.row.au.kind === 'number' ? r.row.au.amount : 0), 0) : 0;
  const mpeAUs = [...new Set(mpeSlots.map((s) => s.au))];
  if (fyp && fypAU > 0 && mpeAUs.length === 1 && (mpeAUs[0] as number) > 0) {
    const mpeAU = mpeAUs[0] as number;
    for (const s of suggestions) {
      if (s.instance.template !== 'alternativePaths') continue;
      const params = s.instance.params as { paths: { id: string; label: string; requirements: { params: { n: number } }[] }[] };
      const figures = params.paths.map((p) => p.requirements[0]?.params.n);
      if (params.paths.length !== 2 || figures.some((n) => typeof n !== 'number')) continue;
      const [lo, hi] = [Math.min(...(figures as number[])), Math.max(...(figures as number[]))];
      const extra = (hi - lo + fypAU) / mpeAU;
      if (!Number.isInteger(extra) || extra < 1) continue;
      for (const p of params.paths) {
        const n = p.requirements[0]?.params.n;
        p.label = n === lo ? `${lo} AU, with the final year project` : `${hi} AU, with ${extra} extra MPE${extra === 1 ? '' : 's'} instead`;
      }
      s.why += ` The ${hi - lo} AU difference matches the final year project (${fypAU} AU) against ${extra} extra MPE${extra === 1 ? '' : 's'} (${extra * mpeAU} AU), so the ways are named that way.`;
    }
  }

  const accepted = input.accepted ?? null;
  const chosenPart = items.find((i) => i.id === 'csl-part')?.chosen;
  const requirements = suggestions
    .filter((s) => accepted === null || accepted.has(s.id))
    .map((s) => (s.id === 'csl' && chosenPart ? { ...s.instance, params: { ...(s.instance.params as object), countedInPart: Number(chosenPart) } } : s.instance));

  const defaults = { ...(profile.data.settingsDefaults as object), requirementOverrides: {} } as Programme['defaults'];
  const finalModules = [...modules.values()].map(({ partSet: _p, ...m }) => m as ModuleDef);
  const programme: Programme = {
    schemaVersion: PROGRAMME_SCHEMA,
    id,
    name,
    cohort,
    catalogueId: id,
    totalAU: num(schedule.summary?.totalRow?.values.total ?? schedule.grandTotal?.value),
    source: { files: [...new Set(drafts.map((d) => d.file))], lastUpdated: schedule.meta.lastUpdated ?? '' },
    buckets,
    typeMap,
    template,
    specialisations,
    slots,
    requirements,
    notes: {
      curriculum: schedule.notes.flatMap((n) => n.lines.map((l) => l.text)),
      mpeList: drafts.filter((d) => d !== schedule).flatMap((d) => d.notes.flatMap((n) => n.lines.map((l) => l.text))),
    },
    defaults,
  };
  return out(programme, finalModules, suggestions);
}
