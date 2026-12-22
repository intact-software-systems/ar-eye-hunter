import { toSessionCleanupCommand } from '@shared-server/rallar-system/group-state/group-presence-mutation-command.ts';
import type { GroupStateMutationCommand, GroupStateMutationService } from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import type {
    GroupMutationCommand,
    GroupMutationComputed,
    GroupMutationFacts,
    GroupMutationRead
} from '@shared-server/rallar-system/group-state/mutation/group-mutation-contracts.ts';
import { computeGroupMutation } from '@shared-server/rallar-system/group-state/mutation/orchestration/compute-group-mutation.ts';
import type { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { readAndComputeGroupPresenceConnect } from '@shared-server/rallar-system/group-state/presence/group-presence-service.ts';
import { readGroupSessionCleanupCandidates } from '@shared-server/rallar-system/group-state/presence/group-session-cleanup.ts';
import {
    computeWsSessionConnectGuard,
    computeWsSessionGenerationClosed,
    isWsSessionGenerationClosed,
    isWsSessionGenerationRecordedClosed,
    isWsSessionObservedAtClosed,
    toWsSessionLifecycleKey,
    type WsSessionCloseHighWaterState,
    type WsSessionGenerationLifecycleRead,
    type WsSessionHighWaterIdentity
} from '@shared-server/rallar-system/websocket/ws-session-generation-computation.ts';
import type { WsSessionGenerationLifecycleService } from '@shared-server/rallar-system/websocket/ws-session-generation-lifecycle.ts';
import type { RuntimeStateEntryValue } from '@shared-server/runtime-state/runtime-state-json-store.ts';
import type { ClientSession } from '@shared/api/client-types.ts';
import type { GroupPresenceSession } from '@shared/api/group-types.ts';
import { describe, expect, it } from 'vitest';

import {
    admissionFor,
    createMutationCommand,
    createMutationFacts,
    createMutationRead,
    groupAdmissionStorageKey
} from '../group-state-concurrency-test-fixtures.ts';
import { groupSessionStorageKey, SCOPE, storedEntry } from '../mutation/group-mutation-test-runtime.ts';

// Scratch evidence, the group presence side of the client-session and WebSocket generation order tests. A group
// presence generation is the browser's random id plus the instant the API process that received the connect stamped,
// and the socket generation its row names is minted by the process the socket reached. Process A's clock runs ahead of
// process B's. Alice's session connects on A, its socket ends, and it reconnects later on B. These tests assert that
// the later connection wins at each decision on the presence path.

const SESSION_ID = 'alice-session';
const A_CLOSED_AT_EPOCH_MS = 10_400; // on A's clock
const AUTH_SESSION = {
    clientId: 'alice',
    username: 'alice',
    sessionId: SESSION_ID,
    issuedAtEpochMs: 1_000,
    expiresAtEpochMs: 1_000_000
} as const;
const IDENTITY: WsSessionHighWaterIdentity = {
    scope: { kind: 'group', ...SCOPE, principalId: 'alice' },
    sessionId: SESSION_ID
};

/** One connection of the session: its socket generation, its presence generation, and the instant both were stamped. */
interface Connection {
    readonly presenceGenerationId: string;
    readonly socketGenerationId: string;
    readonly stampedAtEpochMs: number;
}

const ON_A: Connection = { presenceGenerationId: 'aaaa-presence-on-a', socketGenerationId: 'aaaa-socket-on-a', stampedAtEpochMs: 10_000 };
// Later in real time, on B's clock (A is at least 600 ms ahead).
const ON_B_SKEWED: Connection = { presenceGenerationId: 'bbbb-presence-on-b', socketGenerationId: 'bbbb-socket-on-b', stampedAtEpochMs: 9_800 };
// Equal instants on two processes: the later connection's random ids sort before the earlier one's.
const ON_A_HIGH_ID: Connection = { presenceGenerationId: 'f0000000-presence-on-a', socketGenerationId: 'f0000000-socket-on-a', stampedAtEpochMs: 10_000 };
const ON_B_SAME_INSTANT_LOW_ID: Connection = {
    presenceGenerationId: '00000000-presence-on-b',
    socketGenerationId: '00000000-socket-on-b',
    stampedAtEpochMs: 10_000
};

// The control: one clock, the reconnect stamped after the older connection and before its late close is recorded.
const ON_B_ONE_CLOCK: Connection = { presenceGenerationId: 'bbbb-presence-on-b', socketGenerationId: 'bbbb-socket-on-b', stampedAtEpochMs: 10_200 };

const CASES = [
    { case: 'control, one clock', older: ON_A, newer: ON_B_ONE_CLOCK },
    { case: 'cross-process clock skew (B behind A)', older: ON_A, newer: ON_B_SKEWED },
    { case: 'equal instants, newer ids sort first', older: ON_A_HIGH_ID, newer: ON_B_SAME_INSTANT_LOW_ID }
];

describe.each(CASES)('SCRATCH group presence connect across processes: $case', ({ older, newer }) => {
    it('SCRATCH replaces the older generation\'s active row with the reconnect\'s', () => {
        const computed = computeConnect(newer, readWithRow(connectedRow(older), newer));

        expect(computed.outcome).toBe('write');
        expect(rowOf(computed)).toMatchObject({
            generationId: newer.presenceGenerationId,
            connectionGenerationId: newer.socketGenerationId,
            status: 'active'
        });
    });

    it('SCRATCH connects the reconnect over the row the older socket\'s cleanup already ended', () => {
        const ended = rowOf(computeCleanup(connectedRow(older), connectedRow(older)));
        expect(ended).toMatchObject({ generationId: older.presenceGenerationId, status: 'disconnected' });

        const computed = computeConnect(newer, readWithRow(ended as GroupPresenceSession, newer));

        expect(computed.outcome).toBe('write');
        expect(rowOf(computed)).toMatchObject({ generationId: newer.presenceGenerationId, status: 'active' });
    });

    it('SCRATCH leaves the session present on the reconnect after the older socket\'s late cleanup', async () => {
        const olderRow = connectedRow(older);
        const reconnect = computeConnect(newer, readWithRow(olderRow, newer));
        const stored = reconnect.outcome === 'write' ? rowOf(reconnect) as GroupPresenceSession : olderRow;

        const [candidate] = await cleanupCandidates(stored, older);
        const final = candidate === undefined ? stored : rowOf(computeCleanup(candidate, stored)) ?? stored;

        expect(final).toMatchObject({ generationId: newer.presenceGenerationId, status: 'active' });
    });
});

describe.each(CASES)('SCRATCH group presence cleanup closes only its own: $case', ({ older, newer }) => {
    it('SCRATCH selects no row that carries the newer socket\'s generation for the older socket\'s cleanup', async () => {
        expect(await cleanupCandidates(connectedRow(newer), older)).toEqual([]);
    });

    it('SCRATCH answers the older row\'s cleanup command as a no-op once the newer row is stored', () => {
        const computed = computeCleanup(connectedRow(older), connectedRow(newer));

        expect(computed.outcome).toBe('no-op');
    });

    it('SCRATCH answers a disconnect that names the older presence generation as a no-op on the newer row', () => {
        const command = createMutationCommand({
            operation: 'disconnectPresence',
            sessionId: SESSION_ID,
            input: {
                actorPrincipalId: 'alice',
                actorSessionId: SESSION_ID,
                reason: null,
                principalId: 'alice',
                generationId: older.presenceGenerationId,
                generationVersion: null,
                observedExpiresAtEpochMs: null,
                disconnectedAtEpochMs: null,
                lastHeartbeatAtEpochMs: null,
                expiresAtEpochMs: null
            }
        });

        // A disconnect reads no client-state rows.
        const read = { ...readWithRow(connectedRow(newer), newer), targetClientSessions: null };

        const computed = computeGroupMutation({ command, read, facts: factsAt(A_CLOSED_AT_EPOCH_MS) });

        expect(computed.outcome).toBe('no-op');
    });

    it('SCRATCH ends the older socket\'s own row', async () => {
        const row = connectedRow(older);
        const candidates = await cleanupCandidates(row, older);

        expect(candidates).toEqual([row]);
        expect(rowOf(computeCleanup(row, row))).toMatchObject({ generationId: older.presenceGenerationId, status: 'disconnected' });
    });
});

describe.each(CASES)('SCRATCH group-scope close guard across processes: $case', ({ older, newer }) => {
    it('SCRATCH commits the reconnect\'s presence after the older socket\'s late close was recorded over its guard', async () => {
        const closed = computeWsSessionGenerationClosed(closeFacts(older), lifecycleReadOf(openGuard(newer)));

        const outcome = await readAndComputeGroupPresenceConnect(
            connectDependencies(newer, lifecycleReadOf(closed.state), readWithRow(null, newer))
        );

        expect(outcome.status).toBe('ready-to-commit');
    });

    it('SCRATCH records the reconnect\'s generation in the open guard the older generation holds', async () => {
        const outcome = await readAndComputeGroupPresenceConnect(
            connectDependencies(newer, lifecycleReadOf(openGuard(older)), readWithRow(null, newer))
        );

        expect(outcome.status).toBe('ready-to-commit');
        expect(outcome.status === 'ready-to-commit' ? outcome.lifecycleGuard.state.generationId : null)
            .toBe(newer.presenceGenerationId);
    });
});

describe('SCRATCH group presence cleanup when the row\'s stamping process runs ahead of the closing one', () => {
    // The reverse skew: the presence connect reached B, whose clock is ahead, and the socket lives on A.
    it('SCRATCH ends its own row although the row was stamped after the close on the closing process\'s clock', async () => {
        const row = connectedRow(ON_A);

        const candidates = await readGroupSessionCleanupCandidates(repositoryHolding(row), {
            scope: SCOPE,
            authSession: AUTH_SESSION,
            principalId: 'alice',
            connectionGenerationId: ON_A.socketGenerationId,
            disconnectedAtEpochMs: ON_A.stampedAtEpochMs - 100,
            reason: 'socket-closed'
        });

        expect(candidates).toEqual([row]);
    });
});

function factsAt(nowEpochMs: number, internalAuthority: GroupMutationFacts['internalAuthority'] = 'none'): GroupMutationFacts {
    return {
        ...createMutationFacts(),
        nowEpochMs,
        attemptAtEpochMs: nowEpochMs,
        internalAuthority,
        authenticatedAuthority: internalAuthority === 'none' ? { principalId: 'alice', sessionId: SESSION_ID } : null
    };
}

function connectCommand(connection: Connection): Extract<GroupMutationCommand, { operation: 'connectPresence'; }> {
    // As the browser sends it: no connectedAtEpochMs, so the receiving process's clock stamps the generation.
    return createMutationCommand({
        operation: 'connectPresence',
        sessionId: SESSION_ID,
        commandId: `connect-${connection.presenceGenerationId}`,
        requestId: `connect-${connection.presenceGenerationId}`,
        input: {
            actorPrincipalId: 'alice',
            actorSessionId: SESSION_ID,
            reason: null,
            principalId: 'alice',
            generationId: connection.presenceGenerationId,
            connectionGenerationId: connection.socketGenerationId,
            publicationKey: null,
            connectedAtEpochMs: null,
            lastHeartbeatAtEpochMs: null,
            expiresAtEpochMs: null
        }
    });
}

function computeConnect(connection: Connection, read: GroupMutationRead): GroupMutationComputed {
    return computeGroupMutation({ command: connectCommand(connection), read, facts: factsAt(connection.stampedAtEpochMs) });
}

/** The row a connection's presence connect writes into an empty slot, computed rather than hand-built. */
function connectedRow(connection: Connection): GroupPresenceSession {
    const row = rowOf(computeConnect(connection, readWithRow(null, connection)));
    if (row === null) {
        throw new Error('Fixture: a first presence connect must write');
    }
    return row as GroupPresenceSession;
}

function rowOf(computed: GroupMutationComputed): GroupPresenceSession | null {
    return computed.outcome === 'write' ? computed.guard.value as GroupPresenceSession : null;
}

/** Alice's read of her own session slot; her session's one live client-state row runs at `live`'s socket generation. */
function readWithRow(row: GroupPresenceSession | null, live: Connection): GroupMutationRead {
    const base = createMutationRead();
    return {
        ...base,
        activeMembers: null,
        activeMemberPrincipalIds: null,
        targetMember: base.actorMember,
        targetMemberEntry: base.actorMemberEntry,
        targetPresence: row === null ? null : storedEntry(groupSessionStorageKey(SESSION_ID), row),
        targetAdmission: row === null || row.disconnectedAtEpochMs !== null ? null : storedEntry(
            groupAdmissionStorageKey('alice'),
            admissionFor('alice', [{
                sessionId: row.sessionId,
                generationId: row.generationId,
                generationVersion: row.generationVersion,
                connectedAtEpochMs: row.connectedAtEpochMs
            }])
        ),
        targetClientSessions: [clientSessionEntry(live)]
    };
}

function clientSessionEntry(connection: Connection): RuntimeStateEntryValue<ClientSession> {
    return storedEntry(`client-session:${connection.socketGenerationId}`, {
        ...SCOPE,
        principalId: 'alice',
        clientInstanceId: 'alice-browser',
        sessionId: SESSION_ID,
        generationId: connection.socketGenerationId,
        generationVersion: 1,
        presenceState: 'online',
        transport: 'ws',
        connectionId: connection.socketGenerationId,
        authenticatedAtEpochMs: connection.stampedAtEpochMs,
        connectedAtEpochMs: connection.stampedAtEpochMs,
        lastHeartbeatAtEpochMs: connection.stampedAtEpochMs,
        expiresAtEpochMs: connection.stampedAtEpochMs + 60_000,
        status: 'active',
        disconnectedAtEpochMs: null,
        disconnectReason: null
    });
}

function repositoryHolding(row: GroupPresenceSession): GroupStateRepository {
    return { listPresenceSessionsForSessionIds: async () => [row] } as unknown as GroupStateRepository;
}

/** The rows process A's close of `closing`'s socket selects, at A's close instant. */
async function cleanupCandidates(stored: GroupPresenceSession, closing: Connection): Promise<readonly GroupPresenceSession[]> {
    return await readGroupSessionCleanupCandidates(repositoryHolding(stored), {
        scope: SCOPE,
        authSession: AUTH_SESSION,
        principalId: 'alice',
        connectionGenerationId: closing.socketGenerationId,
        disconnectedAtEpochMs: A_CLOSED_AT_EPOCH_MS,
        reason: 'socket-closed'
    });
}

/** The cleanup's internal disconnect built from the row it selected, computed against the row then stored. */
function computeCleanup(selected: GroupPresenceSession, stored: GroupPresenceSession): GroupMutationComputed {
    const base = readWithRow(stored, ON_A);
    return computeGroupMutation({
        command: toSessionCleanupCommand(selected, A_CLOSED_AT_EPOCH_MS, 'socket-closed'),
        read: { ...base, actorMember: null, actorMemberEntry: null, targetClientSessions: null },
        facts: factsAt(A_CLOSED_AT_EPOCH_MS, 'session-cleanup')
    });
}

function closeFacts(connection: Connection) {
    return {
        ...IDENTITY,
        generationId: connection.socketGenerationId,
        generationStartedAtEpochMs: connection.stampedAtEpochMs,
        disconnectedAtEpochMs: A_CLOSED_AT_EPOCH_MS,
        reason: 'socket-closed',
        expireAtEpochMs: 500_000
    };
}

/** The open guard a connection's committed presence connect leaves: its presence generation at the connect's instant. */
function openGuard(connection: Connection): WsSessionCloseHighWaterState {
    return {
        version: 3,
        status: 'open',
        ...IDENTITY,
        generationId: connection.presenceGenerationId,
        generationStartedAtEpochMs: connection.stampedAtEpochMs,
        expireAtEpochMs: 500_000
    };
}

function lifecycleReadOf(state: WsSessionCloseHighWaterState): WsSessionGenerationLifecycleRead {
    return {
        identity: IDENTITY,
        key: toWsSessionLifecycleKey(IDENTITY),
        revision: 4,
        persistedExpireAtEpochMs: state.expireAtEpochMs,
        state
    };
}

/** The production decision over the real pure lifecycle rules and the real mutation compute; only the reads are canned. */
function connectDependencies(
    connection: Connection,
    lifecycleRead: WsSessionGenerationLifecycleRead,
    mutationRead: GroupMutationRead
): Parameters<typeof readAndComputeGroupPresenceConnect>[0] {
    const command = {
        authorityProof: null,
        descriptor: null,
        command: connectCommand(connection),
        facts: factsAt(connection.stampedAtEpochMs)
    } as unknown as GroupStateMutationCommand;
    const mutationService = {
        read: async () => mutationRead,
        compute: (received: GroupStateMutationCommand, read: GroupMutationRead) =>
            computeGroupMutation({ command: received.command, read, facts: received.facts })
    } as unknown as GroupStateMutationService;
    const sessionGenerationLifecycle: WsSessionGenerationLifecycleService = {
        read: async () => lifecycleRead,
        isGenerationClosed: isWsSessionGenerationClosed,
        isObservedAtClosed: isWsSessionObservedAtClosed,
        isGenerationRecordedClosed: isWsSessionGenerationRecordedClosed,
        computeClosed: computeWsSessionGenerationClosed,
        computeConnectGuard: computeWsSessionConnectGuard,
        write: async () => {
            throw new Error('The decision writes nothing');
        }
    };
    return { command, mutationService, sessionGenerationLifecycle };
}
