import { afterEach, describe, expect, it } from 'vitest';

import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { RoomTurnAlertRepository } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-repository.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createAppInboxTestResilience } from '../../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { storeTurnAlertConsent } from '../../room-move-lists/turn-alerts/room-turn-alert-fixture.ts';
import { createTestAuthSession } from '../group-state-test-runtime.ts';
import {
    commitMutation,
    createRetentionDatabaseFixture,
    prepareMutation,
    requireMutationWrite,
    RETENTION_REF,
    seedRetentionRoom,
    type RetentionDatabaseFixture
} from '../retention/group-retention-database-fixture.ts';
import { createRetentionInbox } from '../retention/group-retention-inbox-fixture.ts';

const LASTING_REF = { ...RETENTION_REF, groupId: 'lasting-room' };

let fixture: RetentionDatabaseFixture | undefined;
afterEach(async () => {
    await fixture?.storage.close();
    fixture = undefined;
});

describe('closing a room for an administrator', () => {
    it('deletes the turn alerts of every player of a room without retention', async () => {
        const { close, current } = await createClosureWorld();
        await seedLastingRoom(current);
        await storeTurnAlertConsent(current.runtime, LASTING_REF, 'owner');
        await storeTurnAlertConsent(current.runtime, LASTING_REF, 'ben');

        expect((await close({ groupRef: LASTING_REF, requestId: 'close-1' })).left).toBeUndefined();

        expect(await new RoomTurnAlertRepository(current.runtime).readRoom(LASTING_REF)).toEqual([]);
    }, 30_000);

    it.each([['temporary', RETENTION_REF], ['lasting', LASTING_REF]] as const)(
        'ends every presence in a %s room and takes nobody in again',
        async (kind, ref) => {
            const { close, current } = await createClosureWorld();
            await (kind === 'temporary' ? seedRetentionRoom(current) : seedLastingRoom(current));
            await connectOwner(current, ref);
            expect((await current.repository.readPresenceSummaryEntries(ref)).presenceSessions).toHaveLength(1);

            const closed = await close({ groupRef: ref, requestId: 'close-1' });

            expect(closed.right).toEqual({ groupRef: ref, alreadyClosed: false });
            const room = await current.repository.readPresenceSummaryEntries(ref);
            expect(room.group?.value).toMatchObject({ status: 'archived', archived: { reason: 'administrator-close' } });
            expect(room.presenceSessions).toEqual([]);
            expect(room.admissions.flatMap(({ value }) => value.admittedSessions)).toEqual([]);
            expect((await current.repository.listEvents(ref)).at(-1)).toMatchObject({
                eventType: 'group-archived',
                reason: 'administrator-close'
            });
            await expect(connectOwner(current, ref)).rejects.toThrow();
        },
        30_000
    );

    it('answers a repeat with its first result and a second close with a room that had closed', async () => {
        const { close, current, submit } = await createClosureWorld();
        await seedRetentionRoom(current);
        const first = await close({ groupRef: RETENTION_REF, requestId: 'close-1' });
        const events = await current.repository.listEvents(RETENTION_REF);

        expect((await submit({ groupRef: RETENTION_REF, requestId: 'close-1' })).right).toEqual(first.right);
        expect((await close({ groupRef: RETENTION_REF, requestId: 'close-2' })).right).toEqual({
            groupRef: RETENTION_REF,
            alreadyClosed: true
        });
        expect(await current.repository.listEvents(RETENTION_REF)).toEqual(events);
    }, 30_000);

    it('closes a room whose rows contradict each other', async () => {
        const { close, current } = await createClosureWorld();
        await seedRetentionRoom(current);
        await seedWrongMemberCount(current);

        expect((await close({ groupRef: RETENTION_REF, requestId: 'close-contradictory' })).right).toEqual({
            groupRef: RETENTION_REF,
            alreadyClosed: false
        });
        expect((await current.repository.findGroup(RETENTION_REF))?.status).toBe('archived');
    }, 30_000);

    it('refuses an unknown room, a caller who is no administrator and an ended administrator session', async () => {
        const { administrator, close, current } = await createClosureWorld();
        await seedRetentionRoom(current);

        expect((await close({ groupRef: LASTING_REF, requestId: 'close-unknown' })).left?.status).toBe(404);
        expect((await close({ groupRef: RETENTION_REF, requestId: 'close-owner' }, current.owner)).left?.status).toBe(403);
        const signedOut = { ...administrator, sessionId: 'signed-out-session' };
        expect((await close({ groupRef: RETENTION_REF, requestId: 'close-late' }, signedOut)).left?.status).toBe(403);
        expect((await current.repository.findGroup(RETENTION_REF))?.status).toBe('active');
    }, 30_000);
});

/** The room's own row counts another number of members than it has. */
async function seedWrongMemberCount(current: RetentionDatabaseFixture): Promise<void> {
    const stored = (await current.repository.findGroupEntry(RETENTION_REF))!;
    await current.repository.updateGroup({ ...stored.value, activeMemberCount: 7 }, stored.entry.revision);
}

async function createClosureWorld() {
    const administrator = createTestAuthSession('operator');
    const current = await createRetentionDatabaseFixture({ adminClientIds: [administrator.clientId] });
    fixture = current;
    await new AuthSessionRepository(current.runtime).putSession(administrator);
    const { inbox, reader } = createRetentionInbox(current);
    const submit = async (
        request: Readonly<{ groupRef: typeof RETENTION_REF; requestId: string; }>,
        caller: IssuedAuthSession = administrator
    ) => await inbox.closeGroupUntilCompletion({ ...request, traceId: 'trace-close' }, caller);
    const close: typeof submit = async (request, caller) => {
        const pending = submit(request, caller);
        const settled = pending.then(() => true);
        while (!(await Promise.race([settled, Promise.resolve(false)]))) {
            await reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
            await new Promise((resolve) => setTimeout(resolve, 5));
        }
        return await pending;
    };
    return { administrator, close, current, submit };
}

async function seedLastingRoom(current: RetentionDatabaseFixture): Promise<void> {
    const { computed } = await prepareMutation(
        current,
        mutationDescriptor({
            operation: 'createGroup',
            scope: LASTING_REF,
            groupId: LASTING_REF.groupId,
            request: {
                requestId: 'create-lasting',
                groupId: LASTING_REF.groupId,
                displayName: 'Lasting room',
                kind: 'room',
                joinMode: 'open',
                createdByPrincipalId: 'owner',
                actorPrincipalId: 'owner'
            }
        })
    );
    await commitMutation(current, requireMutationWrite(computed));
}

async function connectOwner(current: RetentionDatabaseFixture, ref: typeof RETENTION_REF): Promise<void> {
    const generationId = `generation-${crypto.randomUUID()}`;
    const { computed } = await prepareMutation(
        current,
        mutationDescriptor({
            operation: 'connectPresence',
            scope: ref,
            groupId: ref.groupId,
            sessionId: 'owner-session',
            request: {
                requestId: `connect-${generationId}`,
                generationId,
                connectionGenerationId: generationId,
                principalId: 'owner',
                publicationKey: null,
                connectedAtEpochMs: current.nowEpochMs,
                lastHeartbeatAtEpochMs: current.nowEpochMs,
                expiresAtEpochMs: current.nowEpochMs + 60_000,
                actorPrincipalId: 'owner'
            }
        })
    );
    await commitMutation(current, requireMutationWrite(computed));
}
