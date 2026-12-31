import { expect, it } from 'vitest';

import { toDisposableVersionLimits } from '../../../apps/rallar-black-box/scripts/postgres-observation/connect-disposable-postgres.ts';

it('limits a whole transaction where the server has that limit', () => {
    expect(toDisposableVersionLimits(16)).toEqual({});
    expect(toDisposableVersionLimits(17)).toEqual({ transaction_timeout: 4500 });
});

it.each([15, 18, Number.NaN])('refuses PostgreSQL %s, on which the experiment never ran', (major) => {
    expect(() => toDisposableVersionLimits(major)).toThrow(/16 or 17/);
});
