import { describe, expect, it } from 'vitest';

import type { PublicationWorkloadArrival } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/arrival/validate-publication-workload-arrival.ts';
import {
    validatePublicationWorkloadParameters,
    type PublicationWorkloadParameters
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-parameters.ts';
import type { RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/mod.ts';

import { createRooms, expectAdmittedRecipe, POINT } from './publication-workload-test-point.ts';

const ROOM_OF_NINE: PublicationWorkloadParameters = { ...POINT, participantCount: 9 };
const WAVES = { kind: 'waves', size: 3, intervalMs: 12_000, roomJoinAttempts: 4 } as const;

function toArrivalWaitMs(recipe: RallarBlackBoxTestRecipe): number | undefined {
    const connectIndex = recipe.commands.findIndex(({ kind }) => kind === 'rtc.connect');
    const before = recipe.commands[connectIndex - 1];
    return before?.kind === 'wait' ? before.timeoutMs : undefined;
}

function toConnectedTimeoutMs(recipe: RallarBlackBoxTestRecipe): number {
    const barrier = recipe.commands.find(({ kind, commandId }) => kind === 'barrier' && commandId?.endsWith('-connected'));
    if (barrier?.timeoutMs === undefined) {
        throw new Error(`${recipe.recipeId} has no connected barrier.`);
    }
    return barrier.timeoutMs;
}

describe('a room whose subscribers connect in waves', () => {
    const [together] = createRooms(ROOM_OF_NINE);
    const [waves] = createRooms({ ...ROOM_OF_NINE, arrival: WAVES });

    it('has eight subscribers connect three at a time, each wave 12 s after the one before it', () => {
        expect(waves.roles.map(({ role, agentCount, recipe }) => [role, agentCount, recipe.recipeId, toArrivalWaitMs(recipe)]))
            .toEqual([
                ['publisher', 1, 'publication-workload-room-1-publisher', undefined],
                ['subscriber', 3, 'publication-workload-room-1-subscriber-wave-1', undefined],
                ['subscriber', 3, 'publication-workload-room-1-subscriber-wave-2', 12_000],
                ['subscriber', 2, 'publication-workload-room-1-subscriber-wave-3', 24_000]
            ]);
        for (const { recipe } of waves.roles) {
            expectAdmittedRecipe(recipe);
        }
    });

    it('waits for all to be connected as much longer as the last wave comes later, and not longer for anything else', () => {
        const limit = toConnectedTimeoutMs(together.roles[0].recipe);

        expect(new Set(waves.roles.map(({ recipe }) => toConnectedTimeoutMs(recipe)))).toEqual(new Set([limit + 24_000]));
        const withoutConnected = ({ commands }: RallarBlackBoxTestRecipe) => commands.filter(({ commandId }) => !commandId?.endsWith('-connected'));
        expect(withoutConnected(waves.roles[0].recipe)).toEqual(withoutConnected(together.roles[0].recipe));
    });

    it('lets each subscriber ask for its join four times, and the publisher, which joins alone, once', () => {
        const attemptsOf = ({ commands }: RallarBlackBoxTestRecipe) =>
            commands.flatMap((command) => command.kind === 'rtc.connect' ? [command.rallar?.roomJoinAttempts] : []);

        expect(waves.roles.map(({ recipe }) => attemptsOf(recipe))).toEqual([[undefined], [4], [4], [4]]);
        expect(together.roles.map(({ recipe }) => attemptsOf(recipe))).toEqual([[undefined], [undefined]]);
    });
});

describe('the arrival of a point', () => {
    it.each([
        { arrival: { ...WAVES, size: 0 }, path: '$.arrival.size' },
        { arrival: { ...WAVES, intervalMs: 1.5 }, path: '$.arrival.intervalMs' },
        { arrival: { ...WAVES, roomJoinAttempts: 0 }, path: '$.arrival.roomJoinAttempts' },
        { arrival: { kind: 'later' }, path: '$.arrival.kind' }
    ])('is refused at $path', ({ arrival, path }) => {
        expect(validatePublicationWorkloadParameters({ ...POINT, arrival: arrival as PublicationWorkloadArrival }))
            .toEqual([expect.objectContaining({ path, code: 'invalid-arrival' })]);
    });
});
