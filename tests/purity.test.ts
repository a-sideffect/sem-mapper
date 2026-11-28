import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Architecture rule (ARCHITECTURE.md section 1): domain and app layers stay free of
// React, Node, DOM and higher layers.
const root = path.resolve(__dirname, '..', 'src');

function listTs(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return listTs(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

function imports(file: string): string[] {
  const src = fs.readFileSync(file, 'utf8');
  return [...src.matchAll(/(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|import\s+['"]([^'"]+)['"]/g)].map(
    (m) => (m[1] ?? m[2]) as string,
  );
}

const BARE_FORBIDDEN = /^(react|react-dom|vite|node:.*|fs|path|http|https|os|child_process)(\/.*)?$/;
const FORBIDDEN_GLOBALS =
  /\b(document|window|localStorage|sessionStorage|fetch|process)\s*[.(]|\bDate\.now\s*\(|\bMath\.random\s*\(/;

describe('layer purity', () => {
  it('src/domain imports nothing outside src/domain and uses no forbidden globals', () => {
    for (const f of listTs(path.join(root, 'domain'))) {
      for (const spec of imports(f)) {
        if (!spec.startsWith('.')) {
          expect(BARE_FORBIDDEN.test(spec), `${f} imports ${spec}`).toBe(false);
          continue;
        }
        const target = path.resolve(path.dirname(f), spec);
        expect(target.startsWith(path.join(root, 'domain')), `${f} imports ${spec}`).toBe(true);
      }
      expect(FORBIDDEN_GLOBALS.test(fs.readFileSync(f, 'utf8')), `${f} uses a forbidden global`).toBe(false);
    }
  });

  it('src/app imports only domain, app, and non-platform packages', () => {
    for (const f of listTs(path.join(root, 'app'))) {
      for (const spec of imports(f)) {
        if (!spec.startsWith('.')) {
          expect(BARE_FORBIDDEN.test(spec), `${f} imports ${spec}`).toBe(false);
          continue;
        }
        const target = path.resolve(path.dirname(f), spec);
        const ok = target.startsWith(path.join(root, 'domain')) || target.startsWith(path.join(root, 'app'));
        expect(ok, `${f} imports ${spec}`).toBe(true);
      }
    }
  });
});
