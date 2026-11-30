/**
 * Code patterns used by requirements and slots. A pattern is one or more alternatives separated by "/" or "|".
 *   *         any run of characters      SC4*      every code starting SC4
 *   lower x   any single digit           SC4xxx    SC4 followed by three digits (the placeholder style in curriculum sheets)
 *   ?         any single character
 * Everything else matches itself, case-insensitively.
 */
export function matchesPattern(code: string, pattern: string): boolean {
  const c = code.trim().toUpperCase();
  if (c === '') return false;
  return pattern.split(/[/|]/).some((alt) => {
    const a = alt.trim();
    if (a === '') return false;
    let re = '^';
    for (const ch of a) {
      if (ch === '*') re += '.*';
      else if (ch === '?') re += '.';
      else if (ch === 'x') re += '\\d';
      else re += ch.toUpperCase().replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp(re + '$').test(c);
  });
}

/** True when the pattern is a non-empty string whose alternatives are all non-empty. */
export function isValidPattern(pattern: unknown): pattern is string {
  return typeof pattern === 'string' && pattern.trim() !== '' && pattern.split(/[/|]/).every((a) => a.trim() !== '');
}
