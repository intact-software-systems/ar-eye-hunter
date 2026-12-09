import { expect, it } from 'vitest';

import { decodeRoomCheckpoint, decodeRoomCheckpointRead } from '@shared/api/room-directors/room-checkpoint.ts';

// {"x":""} takes eight bytes. Each é takes two more in UTF-8.
const atLimit = 'é'.repeat(32764);

it('accepts a checkpoint with a JSON value of exactly 65,536 UTF-8 bytes', () => {
    const checkpoint = { revision: 1, value: { x: atLimit } };

    expect(decodeRoomCheckpoint(checkpoint)).toEqual(checkpoint);
    expect(decodeRoomCheckpointRead({ checkpoint })).toEqual({ checkpoint });
});

it('reads a room without a save as a null checkpoint', () => {
    expect(decodeRoomCheckpointRead({ checkpoint: null })).toEqual({ checkpoint: null });
});

it.each(
    [
        ['null', null],
        ['missing value', { revision: 1 }],
        ['unexpected field', { revision: 1, value: {}, extra: true }],
        ['zero revision', { revision: 0, value: {} }],
        ['unsafe revision', { revision: Number.MAX_SAFE_INTEGER + 1, value: {} }],
        ['array value', { revision: 1, value: [] }],
        ['non-JSON nested value', { revision: 1, value: { x: Infinity } }],
        ['65,537 UTF-8 bytes', { revision: 1, value: { x: atLimit + '!' } }]
    ] as const
)('rejects a checkpoint with %s', (_name, invalid) => {
    expect(() => decodeRoomCheckpoint(invalid)).toThrow();
    if (invalid !== null) {
        expect(() => decodeRoomCheckpointRead({ checkpoint: invalid })).toThrow();
    }
});

it.each(
    [
        ['a missing checkpoint field', {}],
        ['an unexpected field', { checkpoint: null, extra: true }]
    ] as const
)('rejects a checkpoint read with %s', (_name, invalid) => {
    expect(() => decodeRoomCheckpointRead(invalid)).toThrow();
});
