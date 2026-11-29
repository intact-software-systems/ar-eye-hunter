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
import type { AppClientInboxService } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-service.ts';
import { toAuthenticatedClientMutationContextId } from '@shared-server/rallar-system/client-state/inbox/authenticated-client-mutation-ingress.ts';
import type { GroupStateInboxService } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-service.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import type { Either } from '@shared/resilience/Either.ts';

import {
    delayEntry,
    groupPresenceFacts,
    processNext,
    queuedTypes,
    releaseEntry,
    waitForQueuedType
} from './test-support/app-inbox-queue-entry-test-helpers.ts';
import {
    createAppInboxWsCloseHarness as createHarness,
    createAuthorisedWsCloseFacts as closeFacts,
    type AppInboxWsCloseHarness,
    type AuthorisedWsCloseFacts
} from './test-support/app-inbox-ws-close-test-harness.ts';
import {
    CLOSE_AFTER_SOCKET_MS,
    closedAfterPresence,
    connectGroupPresence,
    createRoom,
    enqueueClientClose,
    enqueueGroupClose,
    PRESENCE_AFTER_SOCKET_MS,
    readActiveConnectionGenerations,
    readHeldGenerations
} from './test-support/app-inbox-ws-close-test-steps.ts';

const SCOPE: StateScope = {
    applicationId: 'ar-eye-hunter',
    workspaceId: 'default'
};
// The lost server held the socket; the client reconnects through holder C.
const HOLDER_B = '00000000-0000-4000-8000-00000000000b';
const HOLDER_C = '00000000-0000-4000-8000-00000000000c';
// A survivor dates a lost server's close at its lease's lapse, after any instant the server itself closed the socket.
const LAPSE_AFTER_CLEAN_CLOSE_MS = 300;

describe('A lost server\'s closes converge with each other and with clean closes inside AppInbox', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('keeps one entry per command when two survivors enqueue a lost server\'s close at once, and ends it once', async () => {
        const harness = await createHarness();
        const rooms = ['two-survivors-room-a', 'two-survivors-room-b'];
        const lost = { ...closedAfterPresence(closeFacts(harness.authSession, 'client-two-survivors', 10)), reason: 'server-lost' };
        await connectThroughHolder(harness, lost, rooms);

        const survivors = [
            { client: harness.client, group: harness.group },
            { client: harness.secondClient, group: harness.secondGroup }
        ];
        const [firstEntry, secondEntry] = await Promise.all(
            survivors.map(async (survivor) => await enqueueSurvivorClose(survivor, lost))
        );
        await processNext(harness.reader);
        await processNext(harness.reader);

        expect(secondEntry).toEqual(firstEntry);
        expect(await readStatuses(harness, AppInboxType.GROUP_PRESENCE_SESSION_CLEANUP)).toEqual([EntityStatus.COMPLETED]);
        expect(await readStatuses(harness, AppInboxType.CLIENT_AUTHORISED_WS_DISCONNECT)).toEqual([EntityStatus.COMPLETED]);
        const state = await readCloseState(harness, rooms);
        expect(state.session).toMatchObject({ status: 'disconnected', disconnectReason: 'server-lost' });
        expect(state.presenceSessions.map(toEndedPresence)).toEqual(rooms.map((groupId) => [groupId, 'server-lost']));
        expect(state.clientDisconnectedEvents).toBe(1);
        expect(state.groupDisconnectedEvents).toEqual([1, 1]);
        expect(state.activeGenerations).toEqual([[], []]);
        expect(await readHeldGenerations(harness, HOLDER_B)).toEqual([]);
    });

    // By the maintainer's ruling "Already closed = no-op", whichever close runs second ends no session or presence row
    // and writes no guard, so the first close's instant and reason stand in both orders.
    it.each([{ runsFirst: 'clean' }, { runsFirst: 'survivor\'s' }] as const)(
        'ends a generation once when its clean close and a survivor\'s close are both stored, the $runsFirst running first',
        async ({ runsFirst }) => {
            const runtimeWrites: string[] = [];
            const harness = await createHarness({
                onConditionalWrite: (_operation, namespace) => {
                    runtimeWrites.push(namespace);
                }
            });
            const rooms = ['stored-twice-room'];
            const clean = closedAfterPresence(closeFacts(harness.authSession, 'client-stored-twice', 20));
            const lost = {
                ...clean,
                disconnectedAtEpochMs: clean.disconnectedAtEpochMs + LAPSE_AFTER_CLEAN_CLOSE_MS,
                reason: 'server-lost'
            };
            await connectThroughHolder(harness, clean, rooms);
            const cleanEntries = await enqueueStoredClose(harness, clean);
            const lostEntries = await enqueueStoredClose(harness, lost);
            const [first, secondEntries] = runsFirst === 'clean' ? [clean, lostEntries] : [lost, cleanEntries];

            for (const entry of secondEntries) {
                await delayEntry(harness.queue, entry);
            }
            await processReady(harness, secondEntries.length);
            const afterFirst = await readCloseState(harness, rooms);
            for (const entry of secondEntries) {
                await releaseEntry(harness.queue, entry);
            }
            runtimeWrites.length = 0;
            await processReady(harness, secondEntries.length);

            // No session, presence, idempotency or guard row: the second close writes nothing at all.
            expect(runtimeWrites).toEqual([]);
            expect(await readCloseState(harness, rooms)).toEqual(afterFirst);
            expect(afterFirst.session).toMatchObject({ status: 'disconnected', disconnectReason: first.reason });
            expect(afterFirst.presenceSessions.map(toEndedPresence)).toEqual([['stored-twice-room', first.reason]]);
            expect(afterFirst.clientDisconnectedEvents).toBe(1);
            expect(afterFirst.groupDisconnectedEvents).toEqual([1]);
            expect(afterFirst.activeGenerations).toEqual([[]]);
            const closedAtFirst = {
                status: 'closed',
                disconnectedAtEpochMs: first.disconnectedAtEpochMs,
                reason: first.reason
            };
            expect(afterFirst.guards.client.state).toMatchObject(closedAtFirst);
            expect(afterFirst.guards.group.state).toMatchObject(closedAtFirst);
            expect(await readStatuses(harness, AppInboxType.GROUP_PRESENCE_SESSION_CLEANUP))
                .toEqual([EntityStatus.COMPLETED, EntityStatus.COMPLETED]);
            expect(await readStatuses(harness, AppInboxType.CLIENT_AUTHORISED_WS_DISCONNECT))
                .toEqual([EntityStatus.COMPLETED, EntityStatus.COMPLETED]);
            expect(await readHeldGenerations(harness, HOLDER_B)).toEqual([]);
        }
    );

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

            expect(await readStatuses(harness, AppInboxType.CLIENT_AUTHORISED_WS_DISCONNECT)).toEqual([EntityStatus.COMPLETED]);
            expect(await harness.clientState.findSessionBySessionId(harness.authSession.sessionId))
                .toMatchObject({ status: 'disconnected', disconnectReason: 'server-lost' });
            expect((await harness.clients.readSnapshot(ref))?.activeSessions).toEqual([]);
            expect(await readHeldGenerations(harness, HOLDER_B)).toEqual([]);
        }
    );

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
            expect(await readStatuses(harness, AppInboxType.CLIENT_AUTHORISED_WS_DISCONNECT)).toEqual([EntityStatus.COMPLETED]);
            expect(
                (await harness.clientState.listEvents(ref)).filter((event) => event.eventType === 'session-disconnected')
            ).toHaveLength(g1DisconnectedEvents);
        }
    );
});

/** The socket's connect through the lost holder B, then its presence in each room, a join after the socket opened. */
async function connectThroughHolder(
    harness: AppInboxWsCloseHarness,
    facts: AuthorisedWsCloseFacts,
    rooms: readonly string[]
): Promise<void> {
    await harness.startAuthorisedWsConnect({ ...facts, holderId: HOLDER_B });
    await processNext(harness.reader);
    for (const groupId of rooms) {
        await createRoom(harness, groupId);
        await connectGroupPresence({
            harness,
            groupId,
            facts,
            presence: groupPresenceFacts(facts, `presence-${groupId}`, PRESENCE_AFTER_SOCKET_MS)
        });
    }
}

/** One survivor's close: its cleanup stored before its disconnect, the disconnect's entry returned. */
async function enqueueSurvivorClose(
    survivor: Readonly<{ client: AppClientInboxService; group: GroupStateInboxService; }>,
    facts: AuthorisedWsCloseFacts
): Promise<ResourceEntry> {
    await enqueueGroupClose(survivor.group, facts);
    return await enqueueClientClose(survivor.client, facts);
}

/** A close's two entries, cleanup then disconnect, stored without running them. */
async function enqueueStoredClose(
    harness: AppInboxWsCloseHarness,
    facts: AuthorisedWsCloseFacts
): Promise<readonly ResourceEntry[]> {
    const storedKeys = new Set((await harness.queue.readEntries()).map((entry) => JSON.stringify(entry.key)));
    await enqueueSurvivorClose(harness, facts);
    return (await harness.queue.readEntries()).filter((entry) => !storedKeys.has(JSON.stringify(entry.key)));
}

async function processReady(harness: AppInboxWsCloseHarness, count: number): Promise<void> {
    for (let index = 0; index < count; index += 1) {
        await processNext(harness.reader);
    }
}

/** A lost server's close, enqueued as a survivor enqueues it: the cleanup is stored and run before the disconnect. */
async function runServerLostClose(harness: AppInboxWsCloseHarness, facts: AuthorisedWsCloseFacts): Promise<void> {
    await enqueueGroupClose(harness.group, facts);
    await processNext(harness.reader);
    await enqueueClientClose(harness.client, facts);
    await processNext(harness.reader);
}

/** The rows a close ends and the guards it writes, as every later reader of the session reads them. */
async function readCloseState(harness: AppInboxWsCloseHarness, rooms: readonly string[]) {
    const principalId = harness.authSession.clientId;
    const ref = { ...SCOPE, principalId };
    const sessionId = harness.authSession.sessionId;
    // The harness's connects name no client instance, so the socket's instance is its auth client.
    const client = await harness.clientState.sessionGenerationLifecycle.read({
        scope: { kind: 'client', ...SCOPE, principalId, clientInstanceId: principalId },
        sessionId
    });
    const group = await harness.groupState.sessionGenerationLifecycle.read({
        scope: { kind: 'group', ...SCOPE, principalId },
        sessionId
    });
    return {
        session: await harness.clientState.findSessionBySessionId(sessionId),
        clientDisconnectedEvents: countDisconnected(await harness.clientState.listEvents(ref)),
        groupDisconnectedEvents: await Promise.all(
            rooms.map(async (groupId) => countDisconnected(await harness.groups.listEvents({ ...SCOPE, groupId })))
        ),
        activeGenerations: await Promise.all(rooms.map(async (groupId) => await readActiveConnectionGenerations(harness, groupId))),
        presenceSessions: await harness.groups.listAllPresenceSessions(),
        guards: {
            client: { revision: client.revision, state: client.state },
            group: { revision: group.revision, state: group.state }
        }
    };
}

/** A room row as a close leaves it: its room and the reason it ended with, or null while it is still live. */
function toEndedPresence(session: Readonly<{ groupId: string; disconnectReason: string | null; }>): readonly [string, string | null] {
    return [session.groupId, session.disconnectReason];
}

function countDisconnected(events: readonly Readonly<{ eventType: string; }>[]): number {
    return events.filter((event) => event.eventType === 'session-disconnected').length;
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

async function readStatuses(harness: AppInboxWsCloseHarness, type: AppInboxType): Promise<readonly EntityStatus[]> {
    const entries = await harness.queue.readEntries();
    const types = await queuedTypes(harness.queue);
    return entries
        .filter((_entry, index) => types[index] === type)
        .map((entry) => entry.status);
}
