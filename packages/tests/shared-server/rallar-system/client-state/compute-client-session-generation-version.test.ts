import { computeClientSessionGenerationVersion } from '@shared-server/rallar-system/client-state/mutation/compute/compute-client-session-generation-version.ts';
import { assertClientMutationRead } from '@shared-server/rallar-system/client-state/mutation/result-validation/assert-client-mutation-read.ts';
import { ClientMutationRejectedError } from '@shared-server/rallar-system/client-state/validation/client-mutation-rejection.ts';
import { expect, it } from 'vitest';

import { connectCommand, emptyRead } from './client-mutation-compute-test-fixtures.ts';

it.each([
    { case: 'no stored number', sessionGenerationVersion: null, guardGenerationVersion: null, next: 1 },
    { case: 'the session\'s number alone', sessionGenerationVersion: 3, guardGenerationVersion: null, next: 4 },
    { case: 'a guard ahead of the session', sessionGenerationVersion: 3, guardGenerationVersion: 5, next: 6 },
    { case: 'the guard\'s number alone', sessionGenerationVersion: null, guardGenerationVersion: 5, next: 6 }
])('raises the connect number above $case', ({ sessionGenerationVersion, guardGenerationVersion, next }) => {
    expect(computeClientSessionGenerationVersion({ sessionGenerationVersion, guardGenerationVersion })).toBe(next);
});

it.each([0, 1.5, Number.NaN])('rejects a read whose close-guard generation version is %s', (guardGenerationVersion) => {
    const command = connectCommand();

    expect(() => assertClientMutationRead(command, { ...emptyRead(command), guardGenerationVersion }))
        .toThrow(ClientMutationRejectedError);
});

it('accepts a read that took no close-guard row and one that carries the guard\'s number', () => {
    const command = connectCommand();

    expect(() => assertClientMutationRead(command, emptyRead(command))).not.toThrow();
    expect(() => assertClientMutationRead(command, { ...emptyRead(command), guardGenerationVersion: 5 })).not.toThrow();
});
