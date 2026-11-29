import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The print summary relies on a print stylesheet. Printing itself cannot be exercised here, so this guards the rules that make it
 * usable: the header and buttons are hidden, the theme is forced light, and cards do not split across pages.
 */
const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'planner.css'), 'utf8');
const print = css.slice(css.indexOf('@media print'));

describe('print stylesheet', () => {
  it('hides the app header, controls and dialogs', () => {
    expect(print).toMatch(/\.no-print[^{]*\.app-header[^{]*\.modal-backdrop[^{]*\{[^}]*display:\s*none\s*!important/);
  });

  it('forces a light, ink-friendly theme even when the app is in dark mode', () => {
    expect(print).toMatch(/:root\[data-theme='dark'\]\s*\{[^}]*--bg:\s*#ffffff[^}]*--text:\s*#000000/);
  });

  it('keeps cards and semesters from splitting across pages', () => {
    expect(print).toMatch(/\.card\s*\{[^}]*break-inside:\s*avoid/);
    expect(print).toMatch(/\.summary-term\s*\{[^}]*break-inside:\s*avoid/);
  });

  it('the summary tab marks its header and print button as not printable', () => {
    const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'App.tsx'), 'utf8');
    const summary = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'features', 'SummaryPage.tsx'), 'utf8');
    expect(app).toContain('app-header no-print');
    expect(summary).toContain('className="row no-print"');
  });
});
