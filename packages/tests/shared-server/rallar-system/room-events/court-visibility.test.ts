import { expect, it } from 'vitest';

import { readGroupMemberVisibility } from '@shared-server/rallar-system/group-state/policy/group-snapshot-visibility-policy.ts';
import { changeRoomEvent, createRoomEvent } from '@shared/api/room-events/room-event.ts';

import { createRetentionDatabaseFixture, RETENTION_REF, seedRetentionRoom } from '../group-state/retention/group-retention-database-fixture.ts';
import { commitEventChange } from './commit-event-change.ts';

it('withdraws an open lobby and keeps both selected courts private through rotation', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        await seedRetentionRoom(fixture);
        const lobby = RETENTION_REF;
        const { nowEpochMs } = fixture;
        const visibility = async (groupId: string) => {
            const snapshot = await fixture.repository.readSnapshot({ ...lobby, groupId });
            if (!snapshot) {
                throw new Error('Missing event room');
            }
            return readGroupMemberVisibility(snapshot.group, undefined, nowEpochMs);
        };
        expect(await visibility(lobby.groupId)).toBe('directory');
        const create = {
            action: 'create',
            courts: [
                { groupId: 'first', capacity: 2, activity: 'checkers' },
                { groupId: 'second', capacity: 2, activity: 'hex' }
            ],
            closesAt: nowEpochMs + 30000
        } as const;
        const before = createRoomEvent({ command: create, lobby, organizerId: 'owner', nowEpochMs });
        await commitEventChange(fixture, { before: null, after: before, command: create });
        expect(await visibility(lobby.groupId)).toBe('none');
        expect(await visibility('first')).toBe('none');
        expect(await visibility('second')).toBe('none');
        const command = { action: 'release', groupId: 'second', occurrence: 1, activity: 'checkers', requeue: false } as const;
        const after = changeRoomEvent({ event: before, principalId: 'owner', command, nowEpochMs });
        await commitEventChange(fixture, { before, after, command });
        expect(after.courts[1].occurrence).toBe(2);
        expect(await visibility('second')).toBe('none');
        expect(await visibility(lobby.groupId)).toBe('none');
    }
    finally {
        await fixture.storage.close();
    }
});
