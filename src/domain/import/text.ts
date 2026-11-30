/**
 * Text normalisation for the import. The raw text is always kept next to the normalised one; this only makes comparison fair.
 * Unicode dashes and quotes become plain ones, non-breaking and zero-width spaces go, runs of whitespace become one space, ends
 * are trimmed. Case is NOT changed here (titles keep how they were written); comparisons lower-case where they need to.
 */

const DASHES = /[‐‑‒–—―−﹘﹣－]/g;
const SPACES = /[   -   　]/g;
const ZERO_WIDTH = /[​-‍⁠﻿]/g;

export function normaliseText(s: string): string {
  return s
    .normalize('NFC')
    .replace(ZERO_WIDTH, '')
    .replace(SPACES, ' ')
    .replace(DASHES, '-')
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”‟]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Lower-case form for comparing labels and markers. */
export const foldText = (s: string): string => normaliseText(s).toLowerCase();

/** "COMPUTER ENGINEERING" to "Computer Engineering" (only when the text is all capitals). */
export function titleCaseIfShouting(s: string): string {
  const t = normaliseText(s);
  if (t !== t.toUpperCase() || t === t.toLowerCase()) return t;
  return t.toLowerCase().replace(/(^|[\s(/-])([a-z])/g, (_, pre: string, ch: string) => pre + ch.toUpperCase());
}

/** A URL-safe id from a label: "High-Performance Computing (HPC)" to "high-performance-computing-hpc". */
export const slugify = (s: string): string =>
  normaliseText(s)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
