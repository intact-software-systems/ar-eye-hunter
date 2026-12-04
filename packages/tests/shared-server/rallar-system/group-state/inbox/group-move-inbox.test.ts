import type {
    GroupMoveDepartureDeadline,
    GroupMoveHistoryDeadline
} from '@shared-server/rallar-system/group-state/move/group-move-deadline.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import { describe, expect, it } from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { toLogicalAppInboxCommand } from '@shared-server/rallar-system/app-inbox/logical-app-inbox-command.ts';
import { encodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import type { GroupMove, GroupMoveRequest } from '@shared/api/mutation/group-move.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import {
    createAuthorityHarness,
    createResilience,
    createRoom,
    SCOPE,
    waitForQueueEntry,
    writeAuthenticated,
    type AuthorityHarness
} from './group-state-inbox-test-runtime.ts';

function request(action: GroupMoveRequest['action']): GroupMoveRequest {
    return {
        requestId: `move-${action}`,
        moveId: 'move-1',
        source: { ...SCOPE, groupId: 'source' },
        destination: { ...SCOPE, groupId: 'destination' },
        action,
        joinCode: null,
        inviteToken: null
    };
}

async function connectOwnerToSource(harness: AuthorityHarness): Promise<(action: GroupMoveRequest['action']) => Promise<GroupMove>> {
    await createRoom(harness, 'source', 'Source');
    await createRoom(harness, 'destination', 'Destination');
    const connected = await writeAuthenticated({
        service: harness.service,
        reader: harness.reader,
        authority: harness.sessions.owner,
        input: {
            traceId: 'move-setup',
            type: AppInboxType.GROUP_PRESENCE_CONNECT,
            resourceId: 'connect-owner',
            contextId: 'source',
            data: {
                scope: SCOPE,
                groupId: 'source',
                sessionId: harness.sessions.owner.sessionId,
                request: {
                    requestId: 'connect-owner',
                    principalId: 'owner',
                    generationId: 'owner-generation',
                    connectionGenerationId: 'owner-connection',
                    publicationKey: null,
                    connectedAtEpochMs: harness.nowEpochMs,
                    lastHeartbeatAtEpochMs: harness.nowEpochMs,
                    expiresAtEpochMs: harness.nowEpochMs + 60_000
                }
            }
        }
    });
    expect(connected.left).toBeUndefined();
    return async (action) => {
        const pending = harness.service.writeGroupMoveUntilCompletion({ request: request(action), traceId: 'move-test' }, harness.sessions.owner);
        await waitForQueueEntry(harness.queue);
        await harness.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createResilience());
        return (await pending).fold((failure) => {
            throw new Error(failure.message);
        }, (move) => move);
    };
}

describe('group moves through AppInbox', () => {
    it('replays the durable committed result without executing another admission', async () => {
        const timings: RallarTimingEvent[] = [];
        const harness = await createAuthorityHarness(['owner'], { timing: (event) => timings.push(event) });
        const act = await connectOwnerToSource(harness);
        await act('propose');
        await act('confirm');
        const committed = await act('commit');
        expect(committed.status).toBe('committed');
        expect(timings.filter((event) => event.component === 'group-move' && event.requestId === 'move-commit').map((event) => [event.operation, event.status]))
            .toEqual([['read', 'ok'], ['compute', 'ok'], ['validate', 'ok'], ['write', 'ok']]);
        expect(timings.some((event) => event.component === 'app-inbox-phase' && event.operation === 'transaction')).toBe(true);
        const replay = await harness.service.writeGroupMoveUntilCompletion({ request: request('commit'), traceId: 'retry' }, harness.sessions.owner);
        expect(replay.right).toEqual(committed);
        expect((await harness.repository.readSnapshot(request('commit').destination))?.memberCount).toBe(1);
        await expect(
            harness.service.writeGroupMoveUntilCompletion(
                { request: { ...request('commit'), action: 'cancel' }, traceId: 'different-command' },
                harness.sessions.owner
            )
        ).rejects.toMatchObject({ status: 409 });
    });

    it('replays a due terminal-history reminder through AppInbox without duplicating its scoped notices', async () => {
        const harness = await createAuthorityHarness(['owner']);
        const deadline: GroupMoveHistoryDeadline = {
            kind: 'terminal-retention',
            source: request('cancel').source,
            moveId: 'collected-move',
            moveCreatedAtEpochMs: harness.nowEpochMs - 1000,
            completedAtEpochMs: harness.nowEpochMs - 100,
            dueAtEpochMs: harness.nowEpochMs,
            principalIds: ['owner']
        };
        async function deliver(traceId: string): Promise<void> {
            await harness.service.enqueueGroupMoveExpiry(deadline, traceId);
            await harness.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createResilience());
        }
        await deliver('first-retirement');
        const notices = [...harness.database.outboxEntries.values()].filter((entry) => entry.key.topicId === 'view.invalidated');
        expect(notices).toHaveLength(1);
        await deliver('retry-after-restart');
        expect([...harness.database.outboxEntries.values()].filter((entry) => entry.key.topicId === 'view.invalidated')).toEqual(notices);
    });

    it('cancels a proposal at once on its organizer departure and replays that signal without a second write', async () => {
        const harness = await createAuthorityHarness(['owner']);
        const act = await connectOwnerToSource(harness);
        const proposal = await act('propose');
        const [organizer] = proposal.participants;
        const departure: GroupMoveDepartureDeadline = {
            kind: 'participant-departure',
            source: proposal.source,
            moveId: proposal.moveId,
            sessionId: organizer.sessionId,
            generationId: organizer.generationId,
            generationVersion: organizer.generationVersion,
            departedAtEpochMs: harness.nowEpochMs
        };
        const invalidations = () => [...harness.database.outboxEntries.values()].filter((entry) => entry.key.topicId === 'view.invalidated');
        const before = invalidations().length;
        async function deliver(traceId: string): Promise<void> {
            await harness.service.enqueueGroupMoveExpiry(departure, traceId);
            await harness.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createResilience());
        }
        await deliver('organizer-left');
        const cancelled = await act('confirm');
        expect(cancelled).toMatchObject({ status: 'cancelled', reason: 'source-roster-changed', completedAtEpochMs: harness.nowEpochMs });
        const after = invalidations();
        expect(after).toHaveLength(before + 1);
        await deliver('organizer-left-replayed');
        expect(invalidations()).toEqual(after);
        expect(await act('confirm')).toEqual(cancelled);
    });

    it('keeps the exact actor session in logical command identity', () => {
        const first = { ...request('confirm'), actorPrincipalId: 'owner', actorSessionId: 'first' };
        const enqueue = { type: AppInboxType.GROUP_MOVE, contextId: 'move', data: encodeJsonWireValue(first) };
        expect(toLogicalAppInboxCommand(enqueue)).not.toEqual(
            toLogicalAppInboxCommand({ ...enqueue, data: encodeJsonWireValue({ ...first, actorSessionId: 'second' }) })
        );
        expect(toLogicalAppInboxCommand(enqueue)).toEqual(toLogicalAppInboxCommand({ ...enqueue, authority: { capturedAt: 123 } }));
    });
});
