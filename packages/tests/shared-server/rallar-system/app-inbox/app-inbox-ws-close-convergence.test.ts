import { describe, expect, it } from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import {
    delayEntry,
    groupPresenceFacts,
    processNext,
    queuedTypes,
    releaseEntry,
    requireQueuedType,
    waitForQueuedType
} from './test-support/app-inbox-queue-entry-test-helpers.ts';
import {
    createAppInboxWsCloseHarness as createHarness,
    createAuthorisedWsCloseFacts as closeFacts,
    pauseNextAuthorisedWsConnectRead,
    pauseNextLifecycleRead,
    type AppInboxWsCloseHarness
} from './test-support/app-inbox-ws-close-test-harness.ts';
import {
    CLOSE_AFTER_SOCKET_MS,
    closedAfterPresence,
    connectGroupPresence,
    createRoom,
    enqueueClientClose,
    enqueueGroupClose,
    enqueueGroupConnect,
    PRESENCE_AFTER_SOCKET_MS,
    readActiveConnectionGenerations,
    readHeldGenerations
} from './test-support/app-inbox-ws-close-test-steps.ts';

const SCOPE: StateScope = {
    applicationId: 'ar-eye-hunter',
    workspaceId: 'default'
};

describe('AppInbox websocket close convergence', () => {
    it('rolls back a client connect when close commits after its lifecycle read', async () => {
        let rollbacks = 0;
        const authoritativeWrites: string[] = [];
        const harness = await createHarness({
            onRollback: () => (rollbacks += 1),
            onConditionalWrite: (_operation, namespace) => {
                authoritativeWrites.push(namespace);
            }
        });
        const facts = closeFacts(harness.authSession, 'client-interleaved-close', 5);
        const pause = pauseNextAuthorisedWsConnectRead(harness.clientState);

        const connectEntry = await harness.startAuthorisedWsConnect({
            authSession: facts.authSession,
            generationId: facts.generationId,
            input: facts.input
        });
        const staleConnect = processNext(harness.reader);
        await pause.reached;
        await enqueueClientClose(harness.client, facts);
        await processNext(harness.secondReader);
        authoritativeWrites.length = 0;
        pause.resume();
        await staleConnect;

        // One guarded batch: the principal guard, then the ticket delete and the lifecycle row, which conflicts and
        // rolls the whole batch back.
        expect(authoritativeWrites.slice(0, 3)).toEqual([
            'client-state:principals',
            'auth-sessions:ws-tickets',
            'ws-session-close-high-water'
        ]);
        expect(rollbacks).toBe(1);
        expect(
            (
                await harness.clients.readSnapshot({
                    ...SCOPE,
                    principalId: harness.authSession.clientId
                })
            )?.activeSessions ?? []
        ).toEqual([]);

        expect(await readHeldGenerations(harness)).toEqual([]);

        await releaseEntry(harness.queue, connectEntry);
        await processNext(harness.reader);
        expect(
            (
                await harness.clients.readSnapshot({
                    ...SCOPE,
                    principalId: harness.authSession.clientId
                })
            )?.activeSessions ?? []
        ).toEqual([]);
        expect(await readHeldGenerations(harness)).toEqual([]);
    });

    it('rolls back a group connect when cleanup commits after its lifecycle read', async () => {
        let rollbacks = 0;
        const authoritativeWrites: string[] = [];
        const harness = await createHarness({
            onRollback: () => (rollbacks += 1),
            onConditionalWrite: (_operation, namespace) => {
                authoritativeWrites.push(namespace);
            }
        });
        await createRoom(harness, 'interleaved-cleanup-room');
        rollbacks = 0;
        const facts = closedAfterPresence(closeFacts(harness.authSession, 'group-interleaved-cleanup', 6));
        const presence = groupPresenceFacts(facts, 'interleaved-presence', PRESENCE_AFTER_SOCKET_MS);
        const pause = pauseNextLifecycleRead(harness.groupState);

        const pending = enqueueGroupConnect({
            harness,
            groupId: 'interleaved-cleanup-room',
            facts,
            presence
        });
        const connectEntry = await waitForQueuedType(
            harness.queue,
            AppInboxType.GROUP_PRESENCE_CONNECT
        );
        const staleConnect = processNext(harness.reader);
        await pause.reached;
        await enqueueGroupClose(harness.group, facts);
        await processNext(harness.secondReader);
        authoritativeWrites.length = 0;
        pause.resume();
        await staleConnect;

        expect(authoritativeWrites[0]).toBe('ws-session-close-high-water');
        expect(rollbacks).toBe(1);
        expect(await activeGroupSessionCount(harness, 'interleaved-cleanup-room')).toBe(0);

        await releaseEntry(harness.queue, connectEntry);
        await processNext(harness.reader);
        const result = await pending;
        expect(result.left).toBeUndefined();
        expect(result.right).toBeDefined();
        expect(await activeGroupSessionCount(harness, 'interleaved-cleanup-room')).toBe(0);
    });

    it('processes connect then disconnect to an inactive client session', async () => {
        const harness = await createHarness();
        const facts = closeFacts(harness.authSession, 'client-connect-first', 10);

        await harness.startAuthorisedWsConnect({
            authSession: facts.authSession,
            generationId: facts.generationId,
            input: facts.input
        });
        await processNext(harness.reader);
        const heldWhileOpen = await readHeldGenerations(harness);
        await enqueueClientClose(harness.client, facts);
        await processNext(harness.reader);

        const snapshot = await harness.clients.readSnapshot({
            ...SCOPE,
            principalId: harness.authSession.clientId
        });
        expect(snapshot?.isOnline).toBe(false);
        expect(snapshot?.activeSessions).toEqual([]);
        expect(heldWhileOpen).toEqual([facts.generationId]);
        expect(await readHeldGenerations(harness)).toEqual([]);
        expect(
            await harness.clientState.connectionHolders.readGenerationRecord({
                sessionId: harness.authSession.sessionId,
                generationId: facts.generationId
            })
        ).toBeNull();
    });

    it('processes disconnect before delayed connect without an orphan active client', async () => {
        const harness = await createHarness();
        const facts = closeFacts(harness.authSession, 'client-disconnect-first', 20);

        await harness.startAuthorisedWsConnect({
            authSession: facts.authSession,
            generationId: facts.generationId,
            input: facts.input
        });
        const connect = await requireQueuedType(
            harness.queue,
            AppInboxType.CLIENT_AUTHORISED_WS_CONNECT
        );
        await delayEntry(harness.queue, connect);
        await enqueueClientClose(harness.client, facts);
        await processNext(harness.reader);
        await releaseEntry(harness.queue, connect);
        await processNext(harness.reader);

        const snapshot = await harness.clients.readSnapshot({
            ...SCOPE,
            principalId: harness.authSession.clientId
        });
        expect(snapshot?.isOnline ?? false).toBe(false);
        expect(snapshot?.activeSessions ?? []).toEqual([]);
        expect(await readHeldGenerations(harness)).toEqual([]);
        expect(await queuedTypes(harness.queue)).toContain(
            AppInboxType.CLIENT_AUTHORISED_WS_DISCONNECT
        );
    });

    it('always enqueues one group cleanup fact and converges connect then cleanup', async () => {
        const harness = await createHarness();
        await createRoom(harness, 'connect-first-room');
        const facts = closedAfterPresence(closeFacts(harness.authSession, 'group-connect-first', 30));
        const presence = groupPresenceFacts(facts, 'presence-connect-first', PRESENCE_AFTER_SOCKET_MS);

        const pending = enqueueGroupConnect({
            harness,
            groupId: 'connect-first-room',
            facts,
            presence
        });
        await waitForQueuedType(harness.queue, AppInboxType.GROUP_PRESENCE_CONNECT);
        await processNext(harness.reader);
        expect((await pending).right).toBeDefined();
        expect(await activeGroupSessionCount(harness, 'connect-first-room')).toBe(1);
        const cleanupCount = await enqueueGroupClose(harness.group, facts);
        expect(cleanupCount).toBe(1);
        await processNext(harness.reader);

        expect(await activeGroupSessionCount(harness, 'connect-first-room')).toBe(0);
    });

    it('closes the presence of a session whose auth session was revoked before its cleanup ran', async () => {
        const harness = await createHarness();
        await createRoom(harness, 'revoked-session-room');
        const facts = closedAfterPresence(closeFacts(harness.authSession, 'group-revoked-session', 35));
        const presence = groupPresenceFacts(facts, 'presence-revoked-session', PRESENCE_AFTER_SOCKET_MS);
        const pending = enqueueGroupConnect({ harness, groupId: 'revoked-session-room', facts, presence });
        await waitForQueuedType(harness.queue, AppInboxType.GROUP_PRESENCE_CONNECT);
        await processNext(harness.reader);
        expect((await pending).right).toBeDefined();
        await harness.revokeAuthSession();

        await enqueueGroupClose(harness.group, facts);
        await processNext(harness.reader);

        expect((await requireQueuedType(harness.queue, AppInboxType.GROUP_PRESENCE_SESSION_CLEANUP)).status)
            .toBe(EntityStatus.COMPLETED);
        expect(await activeGroupSessionCount(harness, 'revoked-session-room')).toBe(0);
    });

    it('refuses a late presence of a closed generation whose client-state row records its start', async () => {
        const harness = await createHarness();
        await createRoom(harness, 'own-close-room');
        const facts = closedAfterPresence(closeFacts(harness.authSession, 'group-own-close', 36));
        await harness.startAuthorisedWsConnect(facts);
        await processNext(harness.reader);
        await connectGroupPresence({
            harness,
            groupId: 'own-close-room',
            facts,
            presence: groupPresenceFacts(facts, 'presence-own-close', PRESENCE_AFTER_SOCKET_MS)
        });

        await enqueueGroupClose(harness.group, facts);
        await processNext(harness.reader);
        const late = await connectGroupPresence({
            harness,
            groupId: 'own-close-room',
            facts,
            presence: groupPresenceFacts(facts, 'presence-own-close-late', 2 * PRESENCE_AFTER_SOCKET_MS)
        });

        expect(late).toMatchObject({ status: 'inactive' });
        expect(await activeGroupSessionCount(harness, 'own-close-room')).toBe(0);
    });

    // The recorded close does not pre-empt the generation policy: the reconnected session holds a live socket of another
    // generation, so its old generation is stale, as `api-v1-group-state-reconnect-resync.json` expects over HTTP.
    it('answers a connect naming the recorded closed generation stale-generation while a newer socket is live', async () => {
        const harness = await createHarness();
        await createRoom(harness, 'reconnected-stale-room');
        const closed = closedAfterPresence(closeFacts(harness.authSession, 'group-stale-closed', 41));
        const reopened = closeFacts(harness.authSession, 'group-stale-reopened', 41 + CLOSE_AFTER_SOCKET_MS + 100);
        await harness.startAuthorisedWsConnect(closed);
        await processNext(harness.reader);
        await enqueueGroupClose(harness.group, closed);
        await processNext(harness.reader);
        await enqueueClientClose(harness.client, closed);
        await processNext(harness.reader);
        await harness.startAuthorisedWsConnect(reopened);
        await processNext(harness.reader);

        const pending = enqueueGroupConnect({
            harness,
            groupId: 'reconnected-stale-room',
            facts: closed,
            presence: groupPresenceFacts(closed, 'presence-stale-closed', CLOSE_AFTER_SOCKET_MS + PRESENCE_AFTER_SOCKET_MS)
        });
        await waitForQueuedType(harness.queue, AppInboxType.GROUP_PRESENCE_CONNECT);
        await processNext(harness.reader);
        const result = await pending;

        expect(result.left).toMatchObject({ status: 403, denial: { code: 'stale-generation' } });
        expect(await activeGroupSessionCount(harness, 'reconnected-stale-room')).toBe(0);
    });

    // Two sockets of one session, as two tabs hold them. With no client-state row naming either, the generation policy
    // admits both presences, so the older socket's later join holds the session's one open guard when B closes.
    it('refuses a socket\'s late presence after its close, though an older socket of the session joined after it', async () => {
        const harness = await createHarness();
        await createRoom(harness, 'two-tab-room');
        const tabA = closeFacts(harness.authSession, 'group-tab-a', 130);
        const tabB = closeFacts(harness.authSession, 'group-tab-b', 230);
        const tabAJoinedAfterBMs = 100 + 5 * PRESENCE_AFTER_SOCKET_MS;
        const closedB = { ...tabB, disconnectedAtEpochMs: tabB.input.connectedAtEpochMs + CLOSE_AFTER_SOCKET_MS + 300 };
        await connectGroupPresence({
            harness,
            groupId: 'two-tab-room',
            facts: tabB,
            presence: groupPresenceFacts(tabB, 'presence-tab-b', PRESENCE_AFTER_SOCKET_MS)
        });
        await connectGroupPresence({
            harness,
            groupId: 'two-tab-room',
            facts: tabA,
            presence: groupPresenceFacts(tabA, 'presence-tab-a', tabAJoinedAfterBMs)
        });

        await enqueueGroupClose(harness.group, closedB);
        await processNext(harness.reader);
        const lateB = await connectGroupPresence({
            harness,
            groupId: 'two-tab-room',
            facts: tabB,
            presence: groupPresenceFacts(tabB, 'presence-tab-b-late', 2 * PRESENCE_AFTER_SOCKET_MS)
        });
        // Today's rule: tab A's socket is the older, and no row records its start, so its presence dated before B's
        // close is refused too.
        const renewedA = await connectGroupPresence({
            harness,
            groupId: 'two-tab-room',
            facts: tabA,
            presence: groupPresenceFacts(tabA, 'presence-tab-a-renewed', tabAJoinedAfterBMs + PRESENCE_AFTER_SOCKET_MS)
        });

        expect(lateB).toMatchObject({ status: 'inactive' });
        expect(renewedA).toMatchObject({ status: 'inactive' });
        expect(await readActiveConnectionGenerations(harness, 'two-tab-room')).toEqual([tabA.generationId]);
    });

    it('does not let an older socket\'s late cleanup close the presence its reconnected socket owns', async () => {
        const harness = await createHarness();
        await createRoom(harness, 'reconnected-socket-room');
        const socketA = closedAfterPresence(closeFacts(harness.authSession, 'group-socket-a', 37));
        const socketB = closeFacts(harness.authSession, 'group-socket-b', 38);
        await connectGroupPresence({
            harness,
            groupId: 'reconnected-socket-room',
            facts: socketA,
            presence: groupPresenceFacts(socketA, 'presence-a', PRESENCE_AFTER_SOCKET_MS)
        });
        // Socket B joins the same group on the same auth session before socket A's close is processed.
        await connectGroupPresence({
            harness,
            groupId: 'reconnected-socket-room',
            facts: socketB,
            presence: groupPresenceFacts(socketB, 'presence-b', PRESENCE_AFTER_SOCKET_MS)
        });

        expect(await enqueueGroupClose(harness.group, socketA)).toBe(1);
        await processNext(harness.reader);

        expect(await activeGroupSessionCount(harness, 'reconnected-socket-room')).toBe(1);
    });

    it('relabels a same-generation presence for the reconnected socket, so the older socket\'s cleanup leaves it', async () => {
        const harness = await createHarness();
        await createRoom(harness, 'relabelled-socket-room');
        const socketA = closedAfterPresence(closeFacts(harness.authSession, 'group-relabel-socket-a', 39));
        const socketB = closeFacts(harness.authSession, 'group-relabel-socket-b', 40);
        // A browser keeps one heartbeat generation across sockets, so socket B's join repeats socket A's presence.
        const presence = groupPresenceFacts(socketA, 'presence-one-heartbeat-generation', PRESENCE_AFTER_SOCKET_MS);
        await connectGroupPresence({ harness, groupId: 'relabelled-socket-room', facts: socketA, presence: presence });
        await connectGroupPresence({ harness, groupId: 'relabelled-socket-room', facts: socketB, presence: presence });

        expect(await enqueueGroupClose(harness.group, socketA)).toBe(1);
        await processNext(harness.reader);

        const sessions = (await harness.groups.listAllPresenceSessions()).filter(
            (session) => session.groupId === 'relabelled-socket-room' && session.disconnectedAtEpochMs === null
        );
        expect(sessions.map((session) => session.connectionGenerationId)).toEqual([socketB.generationId]);
    });

    it(
        'processes group cleanup before delayed presence connect ' + 'without orphan presence',
        async () => {
            const harness = await createHarness();
            await createRoom(harness, 'cleanup-first-room');
            const facts = closedAfterPresence(closeFacts(harness.authSession, 'group-cleanup-first', 40));
            const presence = groupPresenceFacts(facts, 'presence-cleanup-first', PRESENCE_AFTER_SOCKET_MS);

            const pending = enqueueGroupConnect({
                harness,
                groupId: 'cleanup-first-room',
                facts,
                presence
            });
            const connect = await waitForQueuedType(harness.queue, AppInboxType.GROUP_PRESENCE_CONNECT);
            await delayEntry(harness.queue, connect);
            const cleanupCount = await enqueueGroupClose(harness.group, facts);
            expect(cleanupCount).toBe(1);
            await processNext(harness.reader);
            await releaseEntry(harness.queue, connect);
            await processNext(harness.reader);
            await pending;

            expect(await activeGroupSessionCount(harness, 'cleanup-first-room')).toBe(0);
            expect(await queuedTypes(harness.queue)).toContain(
                AppInboxType.GROUP_PRESENCE_SESSION_CLEANUP
            );
        }
    );

    it(
        'suppresses an older delayed client generation ' + 'after a newer generation closes first',
        async () => {
            const harness = await createHarness();
            const older = closeFacts(harness.authSession, 'client-generation-a', 50);
            const newer = closeFacts(harness.authSession, 'client-generation-b', 60);
            const olderConnect = await harness.startAuthorisedWsConnect({
                authSession: older.authSession,
                generationId: older.generationId,
                input: older.input
            });
            const newerConnect = await harness.startAuthorisedWsConnect({
                authSession: newer.authSession,
                generationId: newer.generationId,
                input: newer.input
            });
            await delayEntry(harness.queue, olderConnect);
            await delayEntry(harness.queue, newerConnect);

            await enqueueClientClose(harness.client, newer);
            await processNext(harness.reader);
            await releaseEntry(harness.queue, olderConnect);
            await processNext(harness.reader);
            await releaseEntry(harness.queue, newerConnect);
            await processNext(harness.reader);

            const snapshot = await harness.clients.readSnapshot({
                ...SCOPE,
                principalId: harness.authSession.clientId
            });
            expect(snapshot?.activeSessions ?? []).toEqual([]);
        }
    );

    it('lets an older socket\'s close release only its own generation\'s holder record', async () => {
        const harness = await createHarness();
        const older = closeFacts(harness.authSession, 'client-holder-a', 90);
        const newer = closeFacts(harness.authSession, 'client-holder-b', 100);

        for (const facts of [older, newer]) {
            await harness.startAuthorisedWsConnect({
                authSession: facts.authSession,
                generationId: facts.generationId,
                input: facts.input
            });
            await processNext(harness.reader);
        }
        await enqueueClientClose(harness.client, older);
        await processNext(harness.reader);

        expect(await readHeldGenerations(harness)).toEqual([newer.generationId]);
    });

    it('does not let an older close disconnect a newer active client generation', async () => {
        const harness = await createHarness();
        const older = closeFacts(harness.authSession, 'client-generation-a', 70);
        const newer = closeFacts(harness.authSession, 'client-generation-b', 80);

        await harness.startAuthorisedWsConnect({
            authSession: newer.authSession,
            generationId: newer.generationId,
            input: newer.input
        });
        await processNext(harness.reader);
        await enqueueClientClose(harness.client, older);
        await processNext(harness.reader);

        const snapshot = await harness.clients.readSnapshot({
            ...SCOPE,
            principalId: harness.authSession.clientId
        });
        expect(snapshot?.activeSessions.map((session) => session.generationId)).toEqual([
            newer.generationId
        ]);
    });
});

async function activeGroupSessionCount(
    harness: AppInboxWsCloseHarness,
    groupId: string
): Promise<number> {
    return (await readActiveConnectionGenerations(harness, groupId)).length;
}
