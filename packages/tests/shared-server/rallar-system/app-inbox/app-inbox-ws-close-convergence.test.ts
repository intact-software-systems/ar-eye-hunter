import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import type { AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import type { ClientStateWritten } from '@shared-server/rallar-system/client-state/client-state-service-contracts.ts';
import { AppClientInboxService } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-service.ts';
import { toAuthenticatedClientMutationContextId } from '@shared-server/rallar-system/client-state/inbox/authenticated-client-mutation-ingress.ts';
import { toAuthorisedWsClientConnection } from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';
import { requireGroupStateWritten } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-result-codec.ts';
import type { GroupStateInboxDurableResult } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-result.ts';
import { GroupStateInboxService } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-service.ts';
import type { ConnectGroupPresenceSessionRequest, StateScope } from '@shared/api/state-types.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import type { Either } from '@shared/resilience/Either.ts';

import { TEST_WS_CONNECTION_HOLDER_ID } from '../client-state/connection-holder/test-support/test-ws-connection-holder.ts';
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
    type AppInboxWsCloseHarness,
    type AuthorisedWsCloseFacts
} from './test-support/app-inbox-ws-close-test-harness.ts';

const SCOPE: StateScope = {
    applicationId: 'ar-eye-hunter',
    workspaceId: 'default'
};
// Every group case keeps production's order: a browser joins a room after its socket opened, so its presence is dated
// after the generation's start, and its socket closes after that presence.
const PRESENCE_AFTER_SOCKET_MS = 50;
const CLOSE_AFTER_SOCKET_MS = 500;
const HOLDER_B = '00000000-0000-4000-8000-00000000000b';
const HOLDER_C = '00000000-0000-4000-8000-00000000000c';
describe('AppInbox websocket close convergence', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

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

    it.each([
        { first: 'socket-closed', second: 'server-lost' },
        { first: 'server-lost', second: 'socket-closed' }
    ])('completes a $second close of a generation a $first close already ended as a no-op', async ({ first, second }) => {
        const runtimeWrites: string[] = [];
        const harness = await createHarness({
            onConditionalWrite: (_operation, namespace) => {
                runtimeWrites.push(namespace);
            }
        });
        const facts = closeFacts(harness.authSession, 'client-closed-twice', 110);
        const ref = { ...SCOPE, principalId: harness.authSession.clientId };
        await harness.startAuthorisedWsConnect({
            authSession: facts.authSession,
            generationId: facts.generationId,
            input: facts.input
        });
        await processNext(harness.reader);
        await enqueueClientClose(harness.client, { ...facts, reason: first });
        await processNext(harness.reader);
        const endedSession = await harness.clientState.findSessionBySessionId(harness.authSession.sessionId);
        const eventsAfterFirst = await harness.clientState.listEvents(ref);
        runtimeWrites.length = 0;

        await enqueueClientClose(harness.client, {
            ...facts,
            disconnectedAtEpochMs: facts.disconnectedAtEpochMs + 5_000,
            reason: second
        });
        await processNext(harness.reader);

        expect(await readDisconnectStatuses(harness)).toEqual([EntityStatus.COMPLETED, EntityStatus.COMPLETED]);
        expect(endedSession).toMatchObject({ status: 'disconnected', disconnectReason: first });
        expect(await harness.clientState.findSessionBySessionId(harness.authSession.sessionId)).toEqual(endedSession);
        expect(await harness.clientState.listEvents(ref)).toEqual(eventsAfterFirst);
        expect(eventsAfterFirst.filter((event) => event.eventType === 'session-disconnected')).toHaveLength(1);
        // No client row, idempotency record or lifecycle guard: the first close's instant stands.
        expect(runtimeWrites).toEqual([]);
    });

    it.each([{ login: 'was logged out' }, { login: 'has expired' }] as const)(
        'ends the session of a lost server\'s generation whose login $login, and releases its holder record',
        async ({ login }) => {
            const loginExpiresAtEpochMs = Date.now() + 10_000;
            const harness = await createHarness({ authSessionExpiresAtEpochMs: loginExpiresAtEpochMs });
            const facts = closeFacts(harness.authSession, `client-login-${login.replaceAll(' ', '-')}`, 115);
            const ref = { ...SCOPE, principalId: harness.authSession.clientId };
            await harness.startAuthorisedWsConnect({ ...facts, holderId: HOLDER_B });
            await processNext(harness.reader);
            if (login === 'was logged out') {
                await harness.revokeAuthSession();
            }
            else {
                setClockTo(loginExpiresAtEpochMs);
            }

            await runServerLostClose(harness, { ...facts, reason: 'server-lost' });

            expect(await readDisconnectStatuses(harness)).toEqual([EntityStatus.COMPLETED]);
            expect(await harness.clientState.findSessionBySessionId(harness.authSession.sessionId))
                .toMatchObject({ status: 'disconnected', disconnectReason: 'server-lost' });
            expect((await harness.clients.readSnapshot(ref))?.activeSessions).toEqual([]);
            expect(await readHeldGenerations(harness, HOLDER_B)).toEqual([]);
        }
    );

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

    // Run before G2 connects, the close finds G1 still the session's active generation and ends it with G1's own
    // session-disconnected event; run after, it is a no-op on the client row and writes no event.
    it.each(
        [
            { closeRuns: 'before-g2-connect', g1DisconnectedEvents: 1 },
            { closeRuns: 'before-g2-presence', g1DisconnectedEvents: 0 },
            { closeRuns: 'after-g2-presence', g1DisconnectedEvents: 0 }
        ] as const
    )(
        'keeps a session that reconnected elsewhere active when its lost server\'s close runs $closeRuns ' +
            '($g1DisconnectedEvents G1 disconnect events)',
        async ({ closeRuns, g1DisconnectedEvents }) => {
            const harness = await createHarness();
            await createRoom(harness, 'reconnect-room');
            const g1 = closeFacts(harness.authSession, 'client-g1-holder-b', 120);
            const g2 = closeFacts(harness.authSession, 'client-g2-holder-c', 220);
            // The survivor dates the close at the lapse, after the client reconnected through holder C.
            const lostG1 = {
                ...g1,
                disconnectedAtEpochMs: g2.input.connectedAtEpochMs + CLOSE_AFTER_SOCKET_MS,
                reason: 'server-lost'
            };
            await harness.startAuthorisedWsConnect({ ...g1, holderId: HOLDER_B });
            await processNext(harness.reader);
            await connectGroupPresence({
                harness,
                groupId: 'reconnect-room',
                facts: g1,
                presence: groupPresenceFacts(g1, 'presence-g1', PRESENCE_AFTER_SOCKET_MS)
            });

            if (closeRuns === 'before-g2-connect') {
                await runServerLostClose(harness, lostG1);
            }
            await harness.startAuthorisedWsConnect({ ...g2, holderId: HOLDER_C });
            await processNext(harness.reader);
            if (closeRuns === 'before-g2-presence') {
                await runServerLostClose(harness, lostG1);
            }
            const presence = await connectGroupPresence({
                harness,
                groupId: 'reconnect-room',
                facts: g2,
                presence: groupPresenceFacts(g2, 'presence-g2', PRESENCE_AFTER_SOCKET_MS)
            });
            if (closeRuns === 'after-g2-presence') {
                await runServerLostClose(harness, lostG1);
            }
            const renewed = await connectGroupPresence({
                harness,
                groupId: 'reconnect-room',
                facts: g2,
                presence: groupPresenceFacts(g2, 'presence-g2-renewed', 2 * PRESENCE_AFTER_SOCKET_MS)
            });

            const heartbeatAtEpochMs = Date.now();
            const heartbeat = await heartbeatClientSession(harness, g2, heartbeatAtEpochMs);

            const ref = { ...SCOPE, principalId: harness.authSession.clientId };
            const snapshot = await harness.clients.readSnapshot(ref);
            expect(heartbeat.left).toBeUndefined();
            expect(snapshot?.activeSessions.map((session) => [session.generationId, session.lastHeartbeatAtEpochMs]))
                .toEqual([[g2.generationId, heartbeatAtEpochMs]]);
            expect(await readHeldGenerations(harness, HOLDER_B)).toEqual([]);
            expect(await readHeldGenerations(harness, HOLDER_C)).toEqual([g2.generationId]);
            expect(presence).not.toMatchObject({ status: 'inactive' });
            expect(renewed).not.toMatchObject({ status: 'inactive' });
            expect(await readActiveConnectionGenerations(harness, 'reconnect-room')).toEqual([g2.generationId]);
            expect(await readDisconnectStatuses(harness)).toEqual([EntityStatus.COMPLETED]);
            expect(
                (await harness.clientState.listEvents(ref)).filter((event) => event.eventType === 'session-disconnected')
            ).toHaveLength(g1DisconnectedEvents);
        }
    );
});

/** A lost server's close, enqueued as a survivor enqueues it: the cleanup is stored and run before the disconnect. */
async function runServerLostClose(harness: AppInboxWsCloseHarness, facts: AuthorisedWsCloseFacts): Promise<void> {
    await enqueueGroupClose(harness.group, facts);
    await processNext(harness.reader);
    await enqueueClientClose(harness.client, facts);
    await processNext(harness.reader);
}

/** A heartbeat of the session's generation, as its browser sends one while its socket stays open. */
async function heartbeatClientSession(
    harness: AppInboxWsCloseHarness,
    facts: AuthorisedWsCloseFacts,
    heartbeatAtEpochMs: number
): Promise<Either<AppInboxFailure, ClientStateWritten>> {
    const principalId = harness.authSession.clientId;
    const sessionId = harness.authSession.sessionId;
    const requestId = `heartbeat-${facts.generationId}`;
    const pending = harness.client.processAuthenticatedEntryUntilCompletion({
        traceId: 'trace-test-fixture',
        type: AppInboxType.CLIENT_SESSION_HEARTBEAT,
        topicId: AppInboxType.CLIENT_SESSION_HEARTBEAT,
        resourceId: requestId,
        contextId: toAuthenticatedClientMutationContextId({
            scope: SCOPE,
            principalId,
            callerClientId: principalId,
            callerSessionId: sessionId
        }),
        senderId: principalId,
        data: {
            scope: SCOPE,
            principalId,
            clientInstanceId: principalId,
            sessionId,
            request: {
                generationId: facts.generationId,
                lastHeartbeatAtEpochMs: heartbeatAtEpochMs,
                expiresAtEpochMs: heartbeatAtEpochMs + 60_000,
                actorPrincipalId: principalId,
                actorSessionId: sessionId,
                requestId
            }
        }
    }, harness.authSession);
    await waitForQueuedType(harness.queue, AppInboxType.CLIENT_SESSION_HEARTBEAT);
    await processNext(harness.reader);
    return await pending;
}

/** Moves the clock the AppInbox stamps its messages with to an instant, from where it keeps running. */
function setClockTo(epochMs: number): void {
    const realNow = Date.now;
    const skewMs = epochMs - realNow();
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() + skewMs);
}

function closedAfterPresence(facts: AuthorisedWsCloseFacts): AuthorisedWsCloseFacts {
    return { ...facts, disconnectedAtEpochMs: facts.input.connectedAtEpochMs + CLOSE_AFTER_SOCKET_MS };
}
async function readDisconnectStatuses(harness: AppInboxWsCloseHarness): Promise<readonly EntityStatus[]> {
    const entries = await harness.queue.readEntries();
    const types = await queuedTypes(harness.queue);
    return entries
        .filter((_entry, index) => types[index] === AppInboxType.CLIENT_AUTHORISED_WS_DISCONNECT)
        .map((entry) => entry.status);
}

async function enqueueClientClose(
    service: AppClientInboxService,
    facts: AuthorisedWsCloseFacts
): Promise<void> {
    await service.enqueueAuthorisedWsClientDisconnect({
        connection: toAuthorisedWsClientConnection({
            authSession: facts.authSession,
            generationId: facts.generationId,
            input: facts.input
        }),
        disconnectedAtEpochMs: facts.disconnectedAtEpochMs,
        reason: facts.reason
    });
}

async function enqueueGroupClose(
    service: GroupStateInboxService,
    facts: AuthorisedWsCloseFacts
): Promise<number> {
    return await service.enqueueGroupSessionCleanup({
        connection: toAuthorisedWsClientConnection({
            authSession: facts.authSession,
            generationId: facts.generationId,
            input: facts.input
        }),
        disconnectedAtEpochMs: facts.disconnectedAtEpochMs,
        reason: facts.reason
    });
}

async function createRoom(
    harness: AppInboxWsCloseHarness,
    groupId: string
): Promise<void> {
    const pending = harness.group.processAuthenticatedGroupEntryUntilCompletion({
        traceId: 'trace-test-fixture',
        type: AppInboxType.GROUP_CREATE,
        resourceId: `create-${groupId}`,
        contextId: `${SCOPE.applicationId}:${SCOPE.workspaceId}:${groupId}`,
        senderId: harness.authSession.clientId,
        data: {
            scope: SCOPE,
            request: {
                groupId,
                displayName: groupId,
                kind: 'room',
                joinMode: 'open',
                createdByPrincipalId: harness.authSession.clientId,
                actorPrincipalId: harness.authSession.clientId,
                actorSessionId: harness.authSession.sessionId,
                requestId: `create-${groupId}`
            }
        }
    }, harness.authSession);
    await waitForQueuedType(harness.queue, AppInboxType.GROUP_CREATE);
    await processNext(harness.reader);
    const result = await pending;
    if (!result.right) {
        throw new Error('Expected group creation result');
    }
    expect(requireGroupStateWritten(result.right).status).toBe('created');
}

interface EnqueueGroupConnectInput {
    readonly harness: AppInboxWsCloseHarness;
    readonly groupId: string;
    readonly facts: AuthorisedWsCloseFacts;
    readonly presence: Pick<ConnectGroupPresenceSessionRequest, 'generationId' | 'connectedAtEpochMs' | 'expiresAtEpochMs'>;
}

function enqueueGroupConnect(input: EnqueueGroupConnectInput): Promise<Either<AppInboxFailure, GroupStateInboxDurableResult>> {
    const { harness, groupId, facts } = input;
    const presence = input.presence;
    return harness.group.processAuthenticatedGroupEntryUntilCompletion({
        traceId: 'trace-test-fixture',
        type: AppInboxType.GROUP_PRESENCE_CONNECT,
        resourceId: `presence-${groupId}-${presence.generationId}-${facts.generationId}`,
        contextId: `${SCOPE.applicationId}:${SCOPE.workspaceId}:${groupId}`,
        senderId: harness.authSession.clientId,
        data: {
            scope: SCOPE,
            groupId,
            sessionId: facts.authSession.sessionId,
            request: {
                principalId: facts.authSession.clientId,
                generationId: presence.generationId,
                connectionGenerationId: facts.generationId,
                publicationKey: null,
                connectedAtEpochMs: presence.connectedAtEpochMs,
                lastHeartbeatAtEpochMs: presence.connectedAtEpochMs,
                expiresAtEpochMs: presence.expiresAtEpochMs,
                actorPrincipalId: facts.authSession.clientId,
                actorSessionId: facts.authSession.sessionId,
                requestId: `presence-${groupId}-${presence.generationId}-${facts.generationId}`
            }
        }
    }, harness.authSession);
}

async function connectGroupPresence(input: EnqueueGroupConnectInput): Promise<GroupStateInboxDurableResult> {
    const { harness } = input;
    const pending = enqueueGroupConnect(input);
    await waitForQueuedType(harness.queue, AppInboxType.GROUP_PRESENCE_CONNECT);
    await processNext(harness.reader);
    const result = await pending;
    if (result.right === undefined) {
        throw new Error('Expected a group presence connect result');
    }
    return result.right;
}

async function activeGroupSessionCount(
    harness: AppInboxWsCloseHarness,
    groupId: string
): Promise<number> {
    return (await readActiveConnectionGenerations(harness, groupId)).length;
}

async function readActiveConnectionGenerations(
    harness: AppInboxWsCloseHarness,
    groupId: string
): Promise<readonly string[]> {
    return (await harness.groups.listAllPresenceSessions())
        .filter((session) => session.groupId === groupId && session.disconnectedAtEpochMs === null)
        .map((session) => session.connectionGenerationId);
}

/** The generations the harness's connects recorded under a holder, as a survivor would page them. */
async function readHeldGenerations(
    harness: AppInboxWsCloseHarness,
    holderId: string = TEST_WS_CONNECTION_HOLDER_ID
): Promise<readonly string[]> {
    const page = await harness.clientState.connectionHolders.readHolderPage({
        holderId,
        afterKey: null,
        limit: 100
    });
    return page.records.map((entry) => entry.record.connection.generationId);
}
