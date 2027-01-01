import { RoomViewingRepository } from '@shared-server/rallar-system/room-viewing/room-viewing-repository.ts';
import { ROOM_VIEWINGS_NAMESPACE } from '@shared-server/rallar-system/room-viewing/room-viewing-storage.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { expect, it } from 'vitest';

import { createAuthorityHarness } from '../group-state/inbox/group-state-inbox-test-runtime.ts';

const roomRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const record = {
    roomRef,
    subjectId: 'match-1',
    viewingId: 'viewing-1',
    agreements: [{ principalId: 'ada', participationKey: 'stay-1' }, { principalId: 'ben', participationKey: 'stay-1' }]
};

async function createStoredViewing(value: object) {
    const { runtimeRepository: runtime, repository } = await createAuthorityHarness([]);
    await runtime.upsert({
        namespace: ROOM_VIEWINGS_NAMESPACE,
        key: 'app=app:ws=workspace:group=room',
        value: JSON.stringify(value),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    });
    return { viewings: new RoomViewingRepository(runtime), groups: repository };
}

it('reads a stored viewing only in its own room', async () => {
    const { viewings } = await createStoredViewing(record);
    expect((await viewings.find(roomRef))?.value).toEqual(record);
    expect(await viewings.find({ ...roomRef, groupId: 'other' })).toBeNull();
});

it.each([
    { ...record, roomRef: { ...roomRef, groupId: 'other' } },
    { ...record, extra: true },
    { ...record, viewingId: '' },
    { ...record, subjectId: 'two words' },
    { ...record, agreements: [] },
    { ...record, agreements: [record.agreements[0], { ...record.agreements[0], participationKey: 'stay-2' }] },
    { ...record, agreements: [{ principalId: 'ada' }] },
    { ...record, agreements: [{ ...record.agreements[0], extra: true }] }
])('fails closed for a read and for the room\'s deletion on the stored record %j', async (value) => {
    const { viewings, groups } = await createStoredViewing(value);
    await expect(viewings.find(roomRef)).rejects.toThrow();
    await expect(groups.readRetirementEntries(roomRef)).rejects.toMatchObject({ code: 'group-state-repository-invariant-corruption' });
});
