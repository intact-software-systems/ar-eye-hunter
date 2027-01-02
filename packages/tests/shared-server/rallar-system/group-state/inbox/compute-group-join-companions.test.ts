import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, onTestFinished } from 'vitest';

import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import {
    computeGroupJoinCompanions,
    type GroupJoinCompanionRead,
    type GroupJoinLeader
} from '@shared-server/rallar-system/group-state/inbox/compute-group-join-companions.ts';
import { computeGroupStateInboxResult } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-result.ts';
import { toGroupStateMutationCommand } from '@shared-server/rallar-system/group-state/inbox/to-group-state-mutation-command.ts';
import { writeGroupMutation } from '@shared-server/rallar-system/group-state/mutation/write/write-group-mutation.ts';
import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { createTestAuthSession } from '../group-state-test-runtime.ts';
import { createGroupMoveTestDatabase, DESTINATION, type GroupMoveTestDatabase } from '../move/group-move-test-database.ts';

describe('computeGroupJoinCompanions', () => {
    it('admits each waiting join after the one before it, up to the places the room has', async () => {
        const fixture = await createFixture();
        const leader = await readLeader(fixture, 'bob');
        const waiting = [await readJoin(fixture, 'carol', 'join'), await readJoin(fixture, 'dave', 'join')];

        const companions = computeGroupJoinCompanions({ leader, waiting, mutationService: fixture.service });

        // The room has three places and alice and bob take two of them: dave is left to an attempt that refuses it.
        expect(companions.map(({ entry }) => entry)).toEqual([waiting[0].entry]);
        expect(companions[0].snapshot.group).toMatchObject({
            activeMemberCount: 3,
            snapshotVersion: leader.snapshot.group.snapshotVersion + 1
        });
    });

    it('admits a caller once, whose other joins are left to their own attempts', async () => {
        const fixture = await createFixture();
        const leader = await readLeader(fixture, 'bob');
        const waiting = [
            await readJoin(fixture, 'bob', 'again'),
            await readJoin(fixture, 'carol', 'join'),
            await readJoin(fixture, 'carol', 'again')
        ];

        const companions = computeGroupJoinCompanions({ leader, waiting, mutationService: fixture.service });

        expect(companions.map(({ entry }) => entry)).toEqual([waiting[1].entry]);
    });

    it('leaves out a join that read the room after it changed', async () => {
        const fixture = await createFixture();
        const leader = await readLeader(fixture, 'bob');
        await fixture.storage.sql.begin((transaction) => writeGroupMutation(transaction, leader.computed));
        const waiting = [await readJoin(fixture, 'carol', 'join')];

        expect(computeGroupJoinCompanions({ leader, waiting, mutationService: fixture.service })).toEqual([]);
    });

    it('leaves the joins of a room with a schedule to their own attempts', async () => {
        const fixture = await createFixture();
        const leader = await readLeader(fixture, 'bob');
        const waiting = [await readJoin(fixture, 'carol', 'join')];
        const scheduled = { ...leader, read: { ...leader.read, sessionViewAudience: { ref: DESTINATION, principalIds: [] } } };

        expect(computeGroupJoinCompanions({ leader, waiting, mutationService: fixture.service })).toHaveLength(1);
        expect(computeGroupJoinCompanions({ leader: scheduled, waiting, mutationService: fixture.service })).toEqual([]);
    });
});

async function createFixture(): Promise<GroupMoveTestDatabase> {
    const fixture = await createGroupMoveTestDatabase();
    onTestFinished(() => fixture.storage.close());
    return fixture;
}

async function readJoin(fixture: GroupMoveTestDatabase, principalId: string, requestId: string): Promise<GroupJoinCompanionRead> {
    const session = createTestAuthSession(principalId);
    await fixture.auth.putSession(session);
    const ingress = await fixture.service.captureMutationIngress(
        mutationDescriptor({
            operation: 'joinGroup',
            scope: DESTINATION,
            groupId: DESTINATION.groupId,
            request: { requestId: `${requestId}-${principalId}`, actorPrincipalId: principalId, participation: 'player' }
        }),
        session
    );
    const command = toGroupStateMutationCommand(ingress, { attemptCount: 1, traceId: `trace-${principalId}` }, fixture.nowEpochMs);
    return { entry: toEntry(`${requestId}-${principalId}`), command, read: await fixture.service.read(command) };
}

/** The queued row, which the computation carries along and does not read. */
function toEntry(resourceId: string): ResourceEntry {
    const message = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'server-1',
        route: { topicId: 'join', resourceId, contextId: 'room' },
        toPeerId: 'server-1',
        typeId: 'join.test.v1',
        resource: { resourceId },
        options: { ttlMs: 60_000 }
    });
    return QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.APP_INBOX, Temporal.Now.instant());
}

async function readLeader(fixture: GroupMoveTestDatabase, principalId: string): Promise<GroupJoinLeader> {
    const { command, read } = await readJoin(fixture, principalId, 'join');
    const computed = fixture.service.compute(command, read);
    if (computed.outcome !== 'write') {
        throw new Error('Expected the leading join to be admitted');
    }
    const currentSnapshot = await fixture.repository.readSnapshot(DESTINATION);
    const result = computeGroupStateInboxResult({ command, read, computed, currentSnapshot, recordedEvent: undefined }).right;
    if (result?.kind !== 'group') {
        throw new Error('Expected the leading join to answer with its room');
    }
    return { command, read, computed, snapshot: result.snapshot };
}
