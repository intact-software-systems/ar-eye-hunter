import { validateAuthoritativeGroupSnapshot } from '@shared/api/authoritative-state-validation.ts';
import { expect, it } from 'vitest';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const snapshot = createGroupSnapshotFixture({
    applicationId: 'app', workspaceId: 'space', groupId: 'room', sessionIds: ['alice']
});

function validateCheckpoint(checkpoint: object | null): void {
    validateAuthoritativeGroupSnapshot({ ...snapshot, group: { ...snapshot.group, checkpoint } });
}

// {"x":""} takes eight bytes. Each é takes two more in UTF-8.
const atLimit = 'é'.repeat(32764);

it('accepts a saved checkpoint with a JSON value of exactly 65,536 UTF-8 bytes', () => {
    expect(() => validateCheckpoint({ revision: 1, value: { x: atLimit } })).not.toThrow();
});

it.each([
    ['null', null],
    ['missing value', { revision: 1 }],
    ['unexpected field', { revision: 1, value: {}, extra: true }],
    ['zero revision', { revision: 0, value: {} }],
    ['unsafe revision', { revision: Number.MAX_SAFE_INTEGER + 1, value: {} }],
    ['array value', { revision: 1, value: [] }],
    ['non-JSON nested value', { revision: 1, value: { x: Infinity } }],
    ['65,537 UTF-8 bytes', { revision: 1, value: { x: atLimit + '!' } }]
] as const)('rejects a saved checkpoint with %s', (_name, invalid) => {
    expect(() => validateCheckpoint(invalid)).toThrow();
});
