import type { ParsedPrereq, PrereqNode } from './tree';

type Token =
  | { t: 'code'; code: string; at: number }
  | { t: 'coreq'; at: number }
  | { t: 'and'; at: number }
  | { t: 'or'; at: number }
  | { t: 'lp'; at: number }
  | { t: 'rp'; at: number }
  | { t: 'standing'; year: number; at: number }
  | { t: 'semesters'; count: number; at: number }
  | { t: 'pending'; at: number };

class ParseError extends Error {
  constructor(
    message: string,
    readonly at: number,
  ) {
    super(message);
  }
}

// Each pattern is tried, in order, at the current position (sticky).
const PATTERNS: { re: RegExp; make(m: RegExpExecArray, at: number): Token }[] = [
  { re: /\(\s*co-?\s*req(?:uisite)?\s*\)/iy, make: (_m, at) => ({ t: 'coreq', at }) },
  { re: /TBC\s*\(\s*Pending\s+Approval\s*\)/iy, make: (_m, at) => ({ t: 'pending', at }) },
  { re: /Year\s*(\d)\s*Standing/iy, make: (m, at) => ({ t: 'standing', year: Number(m[1]), at }) },
  { re: /completed\s+(?:at\s+least\s+)?(\d+)\s+semesters?(?:\s+of\s+study)?/iy, make: (m, at) => ({ t: 'semesters', count: Number(m[1]), at }) },
  { re: /[A-Za-z]{2,3}\d{3,4}[A-Za-z]?(?![A-Za-z0-9])/y, make: (m, at) => ({ t: 'code', code: m[0].toUpperCase(), at }) },
  { re: /&|,|\band\b/iy, make: (_m, at) => ({ t: 'and', at }) },
  { re: /\bor\b/iy, make: (_m, at) => ({ t: 'or', at }) },
  { re: /\(/y, make: (_m, at) => ({ t: 'lp', at }) },
  { re: /\)/y, make: (_m, at) => ({ t: 'rp', at }) },
];

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    if (/\s/.test(text[i] as string)) {
      i++;
      continue;
    }
    let matched = false;
    for (const p of PATTERNS) {
      p.re.lastIndex = i;
      const m = p.re.exec(text);
      if (m) {
        tokens.push(p.make(m, i));
        i += m[0].length;
        matched = true;
        break;
      }
    }
    if (!matched) throw new ParseError(`unexpected text "${text.slice(i, i + 12)}"`, i);
  }
  return tokens;
}

/** Joins children into a group, merging nested groups of the same kind and collapsing a single child. */
function group(kind: 'and' | 'or', children: PrereqNode[]): PrereqNode {
  const flat = children.flatMap((c) => (c.kind === kind ? c.children : [c]));
  return flat.length === 1 ? (flat[0] as PrereqNode) : { kind, children: flat };
}

/**
 * expr   := term ( OR term )*
 * term   := factor ( AND factor )*          AND is "&", "," or the word "and"; it binds tighter than OR
 * factor := CODE [ (co-req) ] | Year N Standing | completed N semesters | TBC (Pending Approval) | ( expr )
 */
function parseTokens(tokens: Token[]): PrereqNode {
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  const factor = (): PrereqNode => {
    const tok = next();
    if (!tok) throw new ParseError('the text ends too soon', Number.MAX_SAFE_INTEGER);
    switch (tok.t) {
      case 'code': {
        const coreq = peek()?.t === 'coreq';
        if (coreq) pos++;
        return { kind: 'module', code: tok.code, coreq };
      }
      case 'standing':
        return { kind: 'standing', year: tok.year };
      case 'semesters':
        return { kind: 'semesters', count: tok.count };
      case 'pending':
        return { kind: 'pending' };
      case 'lp': {
        const inner = expr();
        const close = next();
        if (!close || close.t !== 'rp') throw new ParseError('a bracket is not closed', tok.at);
        return inner;
      }
      default:
        throw new ParseError('an operator or bracket is in the wrong place', tok.at);
    }
  };
  const term = (): PrereqNode => {
    const parts = [factor()];
    while (peek()?.t === 'and') {
      pos++;
      parts.push(factor());
    }
    return group('and', parts);
  };
  const expr = (): PrereqNode => {
    const parts = [term()];
    while (peek()?.t === 'or') {
      pos++;
      parts.push(term());
    }
    return group('or', parts);
  };

  const root = expr();
  const rest = peek();
  if (rest) throw new ParseError(rest.t === 'rp' ? 'a closing bracket has no opening bracket' : 'two requirements are not joined by AND or OR', rest.at);
  return root;
}

const NONE = /^(nil|none|n\.?a\.?|-+)$/i;

/** Parses the prerequisite text as printed in the sheet. Never throws: unreadable text comes back as `unparseable`. */
export function parsePrereq(raw: string): ParsedPrereq {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (text === '' || NONE.test(text)) return { kind: 'none', raw: text };
  try {
    return { kind: 'tree', raw: text, root: parseTokens(tokenize(text)) };
  } catch (e) {
    if (e instanceof ParseError) return { kind: 'unparseable', raw: text, reason: e.message };
    throw e;
  }
}
