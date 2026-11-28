import { describe, expect, it } from 'vitest';
import { totalAU } from '../src/domain/model/au';

describe('totalAU', () => {
  it('sums AU across modules', () => {
    expect(totalAU([{ au: 3 }, { au: 4 }, { au: 2.5 }])).toBe(9.5);
  });
  it('returns 0 for an empty list', () => {
    expect(totalAU([])).toBe(0);
  });
  it('treats non-finite AU as 0', () => {
    expect(totalAU([{ au: 3 }, { au: Number.NaN }])).toBe(3);
  });
});
