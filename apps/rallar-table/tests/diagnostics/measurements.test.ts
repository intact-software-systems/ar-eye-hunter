import { expect, it } from 'vitest';

import { age, count } from '../../src/diagnostics/measurements.ts';

it('distinguishes missing, recent and stale field observations', () => {
    expect(age(35000, undefined)).toBe('unknown');
    expect(age(35000, 5000)).toBe('30s ago');
    expect(age(30999, 0)).toBe('stale · 30s ago');
    expect(age(35000, 0)).toBe('stale · 35s ago');
});

it('includes only nonnegative safe integer counts in a shared report', () => {
    expect(count(0)).toBe(0);
    expect(count(undefined)).toBe('unknown');
    expect(count(-1)).toBe('unknown');
    expect(count(Number.MAX_SAFE_INTEGER + 1)).toBe('unknown');
});
