import { RoomViewingRepository } from '@shared-server/rallar-system/room-viewing/room-viewing-repository.ts';
import { ROOM_VIEWINGS_NAMESPACE } from '@shared-server/rallar-system/room-viewing/room-viewing-storage.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { expect, it } from 'vitest';

import { createAuthorityHarness } from '../group-state/inbox/group-state-inbox-test-runtime.ts';

const roomRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const viewing = {
    subjectId: 'match-1',
    viewingId: 'viewing-1',
    agreements: [{ principalId: 'ada', participationKey: 'stay-1' }, { principalId: 'ben', participationKey: 'stay-1' }]
};
const record = { roomRef, withdrawalCount: 2, viewing };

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

it.each([record, { ...record, viewing: null }])('reads the stored record %j only in its own room', async (value) => {
    const { viewings } = await createStoredViewing(value);
    expect((await viewings.find(roomRef))?.value).toEqual(value);
    expect(await viewings.find({ ...roomRef, groupId: 'other' })).toBeNull();
});

it.each([
    { ...record, roomRef: { ...roomRef, groupId: 'other' } },
    { ...record, extra: true },
    { ...record, withdrawalCount: -1 },
    { roomRef, viewing },
    { ...record, viewing: { ...viewing, extra: true } },
    { ...record, viewing: { ...viewing, viewingId: '' } },
    { ...record, viewing: { ...viewing, subjectId: 'two words' } },
    { ...record, viewing: { ...viewing, agreements: [] } },
    { ...record, viewing: { ...viewing, agreements: [viewing.agreements[0], { ...viewing.agreements[0], participationKey: 'stay-2' }] } },
    { ...record, viewing: { ...viewing, agreements: [{ principalId: 'ada' }] } },
    { ...record, viewing: { ...viewing, agreements: [{ ...viewing.agreements[0], extra: true }] } }
])('fails closed for a read and for the room\'s deletion on the stored record %j', async (value) => {
    const { viewings, groups } = await createStoredViewing(value);
    await expect(viewings.find(roomRef)).rejects.toThrow();
    await expect(groups.readRetirementEntries(roomRef)).rejects.toMatchObject({ code: 'group-state-repository-invariant-corruption' });
});
