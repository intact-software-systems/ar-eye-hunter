import { describe, expect, it } from 'vitest';

import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import { createAuthorityHarness } from '../inbox/group-state-inbox-test-runtime.ts';

const ref = { applicationId: 'app', workspaceId: 'workspace', groupId: 'drawing-room' };
const key = 'app=app:ws=workspace:group=drawing-room';
const namespace = 'group-state:room-checkpoints';
const value = { ...ref, checkpoint: { revision: 1, value: { drawing: 'bridge' } } };

describe('room checkpoint storage', () => {
    it('reads the exact scoped row', async () => {
        const harness = await createAuthorityHarness([]);
        await harness.runtimeRepository.upsert({ namespace, key, value: JSON.stringify(value), expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP });
        await harness.runtimeRepository.upsert({
            namespace,
            key: 'app=app:ws=other:group=drawing-room',
            value: JSON.stringify({ ...value, workspaceId: 'other' }),
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        });

        expect((await harness.repository.findGroupCheckpointEntry(ref))?.value).toEqual(value);
        expect(await harness.repository.findGroupCheckpointEntry({ ...ref, groupId: 'empty-room' })).toBeUndefined();
    });

    it.each([
        { ...value, applicationId: 'foreign' },
        { ...value, workspaceId: 'foreign' },
        { ...value, groupId: 'foreign' },
        { ...value, checkpoint: { revision: 0, value: {} } },
        { ...value, checkpoint: { revision: 1, value: [] } },
        { ...value, checkpoint: { revision: 1 } },
        { ...ref, revision: 1, value: {} },
        { ...value, extra: true }
    ])('fails closed as typed corruption for the stored row %j', async (corrupt) => {
        const harness = await createAuthorityHarness([]);
        await harness.runtimeRepository.upsert({ namespace, key, value: JSON.stringify(corrupt), expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP });

        await expect(harness.repository.findGroupCheckpointEntry(ref)).rejects.toMatchObject({
            code: 'group-state-repository-invariant-corruption'
        });
        await expect(harness.repository.readRetirementEntries(ref)).rejects.toMatchObject({
            code: 'group-state-repository-invariant-corruption'
        });
    });
});
