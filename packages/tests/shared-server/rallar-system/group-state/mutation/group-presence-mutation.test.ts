import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { toExpiryCommand, toSessionCleanupCommand } from '@shared-server/rallar-system/group-state/group-presence-mutation-command.ts';
import { decodeGroupMoveDeadline, type GroupMoveDeadline } from '@shared-server/rallar-system/group-state/move/group-move-deadline.ts';
import type {
    GroupMutationCommand,
    GroupMutationComputed,
    GroupMutationFacts,
    GroupMutationRead
} from '@shared-server/rallar-system/group-state/mutation/group-mutation-contracts.ts';
import { computeGroupMutation } from '@shared-server/rallar-system/group-state/mutation/orchestration/compute-group-mutation.ts';
import { readsTargetMoveClaim } from '@shared-server/rallar-system/group-state/mutation/presence/compute-group-presence-move-departure.ts';
import { validateGroupMutation } from '@shared-server/rallar-system/group-state/mutation/state-validation/validate-group-mutation.ts';
import { decodePersistedALMessageRow } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { GroupPresenceSession } from '@shared/api/group-types.ts';
import { describe, expect, it } from 'vitest';
import { GroupBarrierRepository } from '../group-barrier-repository.ts';
import { createMutationCommand, createMutationFacts, createMutationRead } from '../group-state-concurrency-test-fixtures.ts';

import {
    createAcceptedLayoutRow,
    createRelayAcceptedLayoutRow,
    groupRef,
    groupSessionStorageKey,
    groupStorageKey,
    presenceFor,
    SCOPE,
    storagePart,
    storedEntry
} from './group-mutation-test-runtime.ts';
import { computeDescriptorMutation, GRANT_ROOM, requireWrite, seedGrantRoom } from './group-publication-grant-test-runtime.ts';
import { SUBSCRIPTION_NOW_EPOCH_MS, writeClientSessionRow } from './group-topic-subscription-test-runtime.ts';

describe('group presence mutation computation', () => {
    it('rejects a canonical target session whose value belongs to another principal', () => {
        const wrongPrincipalSession = presenceFor('bob', 'alice-session', 'generation-1');
        const read: GroupMutationRead = {
            ...createMutationRead(),
            targetPresence: storedEntry(groupSessionStorageKey('alice-session'), wrongPrincipalSession)
        };
        const internalRead: GroupMutationRead = {
            ...read,
            actorMember: null,
            actorMemberEntry: null,
            targetMember: read.actorMember,
            targetMemberEntry: read.actorMemberEntry
        };
        const disconnect = createMutationCommand({
            operation: 'disconnectPresence',
            sessionId: 'alice-session',
            commandId: 'cleanup-command',
            requestId: 'cleanup-command',
            input: {
                actorPrincipalId: null,
                actorSessionId: null,
                reason: null,
                principalId: 'alice',
                generationId: 'generation-1',
                generationVersion: 1_000,
                observedExpiresAtEpochMs: 10_000,
                disconnectedAtEpochMs: 2_000,
                lastHeartbeatAtEpochMs: null,
                expiresAtEpochMs: null
            }
        });
        const facts: GroupMutationFacts = {
            ...createMutationFacts(),
            internalAuthority: 'session-cleanup',
            authenticatedAuthority: null
        };
        const appointment = createMutationCommand({
            operation: 'appointDirector',
            input: {
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                reason: null,
                heartbeatTtlMs: 5_000
            }
        });

        expect(() =>
            computeGroupMutation({
                command: disconnect,
                read: internalRead,
                facts
            })
        ).toThrow(/target presence principal.*command|command slot identity/i);
        expect(() =>
            computeGroupMutation({
                command: appointment,
                read,
                facts: createMutationFacts()
            })
        ).toThrow(/target presence principal.*command|command slot identity/i);
    });

    it.each(['socket-closed', 'server-lost'])(
        'ends a room row a WebSocket close cleans up with that close\'s reason %s, on the row and its event',
        (reason) => {
            const computed = requireWrite(computeAliceCleanup((presence) => toSessionCleanupCommand(presence, 2_000, reason)));

            expect(computed.guard.value).toMatchObject({
                status: 'disconnected',
                disconnectedAtEpochMs: 2_000,
                disconnectReason: reason
            });
            expect(computed.event).toMatchObject({ eventType: 'session-disconnected', reason });
        }
    );

    it('refuses a WebSocket close cleanup that names no close reason', () => {
        expect(() =>
            computeAliceCleanup((presence) => {
                const command = toSessionCleanupCommand(presence, 2_000, 'socket-closed');
                return { ...command, input: { ...command.input, reason: null } } as GroupMutationCommand;
            })
        ).toThrow('requires a disconnect carrying its close\'s reason');
    });
});

describe('presence connect connection generation', () => {
    it('commits a connect asserted by the session\'s live connection generation', async () => {
        const runtime = await roomWithBobSocket('bob-ws-generation-1');

        const { computed } = await computeBobConnect(runtime, 'bob-ws-generation-1');

        expect(requireWrite(computed).guard.value).toMatchObject({
            sessionId: 'bob-session',
            generationId: 'bob-presence-generation-1',
            connectionGenerationId: 'bob-ws-generation-1',
            status: 'active'
        });
    });

    it('refuses a connect naming a dead connection generation as stale-generation and writes nothing', async () => {
        const runtime = await roomWithBobSocket('bob-ws-generation-1');
        await writeClientSessionRow({ runtime, principalId: 'bob', generationId: 'bob-ws-generation-2', overrides: {} });

        const { command, read, computed } = await computeBobConnect(runtime, 'bob-ws-generation-1');

        expect(computed).toMatchObject({
            outcome: 'rejected',
            rejectionCode: 'group-policy-denied',
            policyDenial: { code: 'stale-generation' }
        });
        expect(validateGroupMutation({ command: command.command, read, facts: command.facts, computed })).toEqual([]);
    });

    it('keeps admitting a connect from a session that holds no live client-state row', async () => {
        const runtime = new GroupBarrierRepository();
        await seedGrantRoom(runtime);

        const { computed } = await computeBobConnect(runtime, 'bob-ws-generation-1');

        expect(requireWrite(computed).guard.value).toMatchObject({ connectionGenerationId: 'bob-ws-generation-1' });
    });
});

describe('heartbeat lease renewal classification', () => {
    const heartbeat = () =>
        createMutationCommand({
            operation: 'heartbeatPresence',
            sessionId: 'alice-session',
            input: {
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                reason: null,
                principalId: 'alice',
                generationId: 'generation-1',
                publicationKey: null,
                lastHeartbeatAtEpochMs: 1_500,
                expiresAtEpochMs: 12_000
            }
        });

    it('renews the lease with no presence-summary work under damped formation', () => {
        const computed = computeGroupMutation({
            command: heartbeat(),
            read: createHeartbeatRead(),
            facts: createMutationFacts()
        });

        expect(computed.outcome).toBe('write');
        if (computed.outcome !== 'write') {
            return;
        }
        expect(computed.outboxWrites).toEqual([]);
        expect(computed.receipt.outboxIds).toEqual([]);
        expect(computed.guard.value).toMatchObject({
            lastHeartbeatAtEpochMs: 1_500,
            expiresAtEpochMs: 12_000
        });
        expect(computed.event?.eventType).toBe('session-heartbeat');
    });

    it('expands a lapsed-lease revival as an online transition under damped formation', () => {
        const read = createHeartbeatRead();
        const lapsed: GroupMutationRead = {
            ...read,
            targetPresence: storedEntry(groupSessionStorageKey('alice-session'), {
                ...read.targetPresence!.value,
                expiresAtEpochMs: 1_800
            })
        };

        const computed = computeGroupMutation({
            command: heartbeat(),
            read: lapsed,
            facts: createMutationFacts()
        });

        expect(computed.outcome).toBe('write');
        if (computed.outcome !== 'write') {
            return;
        }
        expect(computed.outboxWrites).toHaveLength(1);
        expect(computed.receipt.outboxIds).toHaveLength(1);
    });

    it('expands when the stored summary does not list the session under damped formation', () => {
        const read = createHeartbeatRead();
        const unlisted: GroupMutationRead = {
            ...read,
            presenceSummary: storedEntry(groupStorageKey(), {
                ...read.presenceSummary!.value,
                activeSessionIds: [],
                activeSessions: [],
                activePrincipalIds: [],
                activePrincipalCount: 0,
                activeSessionCount: 0
            })
        };

        const computed = computeGroupMutation({
            command: heartbeat(),
            read: unlisted,
            facts: createMutationFacts()
        });

        expect(computed.outcome).toBe('write');
        if (computed.outcome !== 'write') {
            return;
        }
        expect(computed.outboxWrites).toHaveLength(1);
    });
});

describe('presence lease bound', () => {
    const DAY_MS = 86_400_000;
    const FAR_FUTURE_EPOCH_MS = 365 * DAY_MS;
    // The longest a renewal-free session is admitted: the presence lease cap (five minutes).
    const LEASE_CAP_MS = 5 * 60 * 1_000;
    // The lane attempted the command five seconds after its ingress.
    const facts: GroupMutationFacts = { ...createMutationFacts(), attemptAtEpochMs: 7_000 };
    const longestExpiresAtEpochMs = 7_000 + LEASE_CAP_MS;

    it.each(
        [
            ['a connect that asks for a year', createConnectLeaseRead(null), leaseConnect(FAR_FUTURE_EPOCH_MS), longestExpiresAtEpochMs],
            ['a connect that names no expiry', createConnectLeaseRead(null), leaseConnect(null), longestExpiresAtEpochMs],
            ['a connect that asks for less', createConnectLeaseRead(null), leaseConnect(120_000), 120_000],
            ['a repeated connect over a longer stored lease', createConnectLeaseRead(FAR_FUTURE_EPOCH_MS), leaseConnect(120_000), longestExpiresAtEpochMs],
            ['a heartbeat that asks for a year', createStoredLeaseRead(10_000), leaseHeartbeat(FAR_FUTURE_EPOCH_MS), longestExpiresAtEpochMs],
            ['a heartbeat that asks for less', createStoredLeaseRead(10_000), leaseHeartbeat(120_000), 120_000],
            ['a heartbeat over a longer stored lease', createStoredLeaseRead(FAR_FUTURE_EPOCH_MS), leaseHeartbeat(120_000), longestExpiresAtEpochMs],
            [
                'a heartbeat over a longer stored lease that names no expiry',
                createStoredLeaseRead(FAR_FUTURE_EPOCH_MS),
                leaseHeartbeat(null),
                longestExpiresAtEpochMs
            ]
        ] as const
    )('lets a session stay present at most the lease cap after the attempt: %s', (_case, read, command, expiresAtEpochMs) => {
        const computed = requireWrite(computeGroupMutation({ command, read, facts }));

        expect(computed.guard.value).toMatchObject({ status: 'active', expiresAtEpochMs });
    });
});

describe('presence drain', () => {
    const drain = (overrides: Partial<{ readonly principalId: string; readonly generationId: string; }> = {}) =>
        createMutationCommand({
            operation: 'drainPresence',
            sessionId: 'alice-session',
            input: {
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                reason: null,
                principalId: overrides.principalId ?? 'alice',
                generationId: overrides.generationId ?? 'generation-1'
            }
        });
    const withStoredSession = (read: GroupMutationRead, session: GroupPresenceSession): GroupMutationRead => ({
        ...read,
        targetPresence: storedEntry(groupSessionStorageKey('alice-session'), session)
    });

    it('marks the caller\'s active session draining at the command\'s time and enqueues presence-summary work', () => {
        const computed = requireWrite(computeGroupMutation({
            command: drain(),
            read: createRelayDrainRead(),
            facts: createMutationFacts()
        }));

        expect(computed.guard.value).toEqual({
            ...presenceFor('alice', 'alice-session', 'generation-1'),
            drainingAtEpochMs: 2_000
        });
        expect(computed.event?.eventType).toBe('session-draining');
        expect(computed.outboxWrites).toHaveLength(1);
        expect(computed.receipt.outboxIds).toHaveLength(1);
    });

    // Ruling 8 of 2026-12-02: only a relay may drain, so a drain never re-plans a room around a session that relays nothing.
    it.each(
        [
            ['a leaf, with one neighbour', { 'alice-session': ['bob-session'], 'bob-session': ['alice-session'] }],
            ['a session the layout does not name', { 'bob-session': ['carol-session'], 'carol-session': ['bob-session'] }],
            ['a member of a full mesh, whose neighbours are neighbours of each other', {
                'alice-session': ['bob-session', 'carol-session'],
                'bob-session': ['alice-session', 'carol-session'],
                'carol-session': ['alice-session', 'bob-session']
            }]
        ] as const
    )('answers a drain of %s in the accepted layout as a no-op', (name, nextHopsBySessionId) => {
        const read = withAcceptedLayout(createHeartbeatRead(), nextHopsBySessionId);

        const computed = computeGroupMutation({ command: drain(), read, facts: createMutationFacts() });

        expect(computed.outcome, name).toBe('no-op');
    });

    it('answers a drain as a no-op while the room has no accepted layout, or one it removed', () => {
        const removed = withAcceptedLayout(createHeartbeatRead(), createRelayDrainRead().acceptedLayoutRow!.snapshot.nextHopsBySessionId, 'removed');

        for (const read of [createHeartbeatRead(), removed]) {
            expect(computeGroupMutation({ command: drain(), read, facts: createMutationFacts() }).outcome).toBe('no-op');
        }
    });

    it('answers a repeat on a draining session as a no-op that keeps the first instant', () => {
        const read = createRelayDrainRead();
        const draining = withStoredSession(read, { ...read.targetPresence!.value, drainingAtEpochMs: 1_500 });

        const computed = computeGroupMutation({ command: drain(), read: draining, facts: createMutationFacts() });

        expect(computed.outcome).toBe('no-op');
    });

    it('refuses a drain of a session that belongs to another principal', () => {
        const read = createRelayDrainRead();
        const bobs = withStoredSession(read, presenceFor('bob', 'alice-session', 'generation-1'));

        expect(() => computeGroupMutation({ command: drain(), read: bobs, facts: createMutationFacts() }))
            .toThrow(/target presence principal.*command|command slot identity/i);
    });

    it('writes nothing for a drain that names a stale generation', () => {
        const computed = computeGroupMutation({
            command: drain({ generationId: 'generation-0' }),
            read: createRelayDrainRead(),
            facts: createMutationFacts()
        });

        expect(computed.outcome).toBe('no-op');
    });

    it('writes nothing for a drain of a disconnected session', () => {
        const read = createRelayDrainRead();
        const disconnected = withStoredSession(read, {
            ...read.targetPresence!.value,
            status: 'disconnected',
            disconnectedAtEpochMs: 1_500,
            disconnectReason: 'closed'
        });

        const computed = computeGroupMutation({ command: drain(), read: disconnected, facts: createMutationFacts() });

        expect(computed.outcome).toBe('no-op');
    });

    it('refuses a drain of a session that is not found, as the heartbeat does', () => {
        const read: GroupMutationRead = { ...createRelayDrainRead(), targetPresence: null };

        expect(() => computeGroupMutation({ command: drain(), read, facts: createMutationFacts() }))
            .toThrow('Group presence session not found: alice-session');
    });

    describe('a disconnect of a presence that is gone', () => {
        const disconnect = () =>
            createMutationCommand({
                operation: 'disconnectPresence',
                sessionId: 'alice-session',
                input: {
                    actorPrincipalId: 'alice',
                    actorSessionId: 'alice-session',
                    reason: 'left',
                    principalId: 'alice',
                    generationId: 'generation-1',
                    generationVersion: null,
                    observedExpiresAtEpochMs: null,
                    disconnectedAtEpochMs: null,
                    lastHeartbeatAtEpochMs: null,
                    expiresAtEpochMs: null
                }
            });
        const gone = (): GroupMutationRead => ({ ...createHeartbeatRead(), targetPresence: null });

        it('changes nothing for a member, and publishes nothing', () => {
            const computed = computeGroupMutation({ command: disconnect(), read: gone(), facts: createMutationFacts() });

            expect(computed).toMatchObject({ outcome: 'no-op', receipt: { eventId: null, outboxIds: [], rejection: null } });
        });

        it('is refused as before for one who has no membership', () => {
            const read: GroupMutationRead = { ...gone(), actorMember: null, actorMemberEntry: null, targetMember: null, targetMemberEntry: null };

            expect(() => computeGroupMutation({ command: disconnect(), read, facts: createMutationFacts() })).toThrow(
                'Group presence session not found: alice-session'
            );
        });

        it('leaves a presence alone that came back since, under its own generation', () => {
            const read = withStoredSession(createHeartbeatRead(), presenceFor('alice', 'alice-session', 'generation-2'));

            expect(computeGroupMutation({ command: disconnect(), read, facts: createMutationFacts() }).outcome).toBe('no-op');
        });
    });

    it('keeps the drain instant across a heartbeat', () => {
        const read = createHeartbeatRead();
        const draining = withStoredSession(read, { ...read.targetPresence!.value, drainingAtEpochMs: 1_500 });
        const heartbeat = createMutationCommand({
            operation: 'heartbeatPresence',
            sessionId: 'alice-session',
            input: {
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                reason: null,
                principalId: 'alice',
                generationId: 'generation-1',
                publicationKey: null,
                lastHeartbeatAtEpochMs: 1_800,
                expiresAtEpochMs: 12_000
            }
        });

        const computed = requireWrite(computeGroupMutation({ command: heartbeat, read: draining, facts: createMutationFacts() }));

        expect(computed.guard.value).toMatchObject({ drainingAtEpochMs: 1_500, lastHeartbeatAtEpochMs: 1_800 });
    });

    it.each(
        [
            ['keeps the drain across a re-PUT of the same generation', 'generation-1', null, 1_500],
            ['clears the drain when a new generation connects', 'generation-2', 1_900, null]
        ] as const
    )('%s', (name, generationId, connectedAtEpochMs, drainingAtEpochMs) => {
        const read = createHeartbeatRead();
        // A connect reads the caller's live client sessions; none here admits its connection generation.
        const draining: GroupMutationRead = {
            ...withStoredSession(read, { ...read.targetPresence!.value, drainingAtEpochMs: 1_500 }),
            targetClientSessions: []
        };
        const connect = createMutationCommand({
            operation: 'connectPresence',
            sessionId: 'alice-session',
            input: {
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                reason: null,
                principalId: 'alice',
                generationId,
                connectionGenerationId: `ws-${generationId}`,
                publicationKey: null,
                connectedAtEpochMs,
                lastHeartbeatAtEpochMs: 1_950,
                expiresAtEpochMs: 12_000
            }
        });

        const computed = requireWrite(computeGroupMutation({ command: connect, read: draining, facts: createMutationFacts() }));

        expect(computed.guard.value, name).toMatchObject({ status: 'active', generationId, drainingAtEpochMs });
    });

    it('answers a drain of a group that is no longer active as a no-op, so the leaver leaves at once', () => {
        const read = createRelayDrainRead();
        const expired: GroupMutationRead = {
            ...read,
            group: storedEntry(groupStorageKey(), { ...read.group!.value, expiresAtEpochMs: 1_500 })
        };

        const computed = computeGroupMutation({ command: drain(), read: expired, facts: createMutationFacts() });

        expect(computed.outcome).toBe('no-op');
    });
});

describe('presence that ends a pinned move participant generation', () => {
    const claim = { source: groupRef('pure-room'), moveId: 'move-1', principalId: 'alice' };
    const departure = {
        kind: 'participant-departure',
        source: groupRef('pure-room'),
        moveId: 'move-1',
        sessionId: 'alice-session',
        generationId: 'generation-1',
        generationVersion: 1_000
    };
    const claimed = (read: GroupMutationRead = createHeartbeatRead()): GroupMutationRead => ({ ...read, targetMoveClaim: claim });
    const disconnect = (generationId = 'generation-1') =>
        createMutationCommand({
            operation: 'disconnectPresence',
            sessionId: 'alice-session',
            input: {
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                reason: null,
                principalId: 'alice',
                generationId,
                generationVersion: 1_000,
                observedExpiresAtEpochMs: null,
                disconnectedAtEpochMs: null,
                lastHeartbeatAtEpochMs: null,
                expiresAtEpochMs: null
            }
        });
    const connect = (generationId: string, connectedAtEpochMs: number) =>
        createMutationCommand({
            operation: 'connectPresence',
            sessionId: 'alice-session',
            input: {
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                reason: null,
                principalId: 'alice',
                generationId,
                connectionGenerationId: `ws-${generationId}`,
                publicationKey: null,
                connectedAtEpochMs,
                lastHeartbeatAtEpochMs: null,
                expiresAtEpochMs: null
            }
        });
    const heartbeat = createMutationCommand({
        operation: 'heartbeatPresence',
        sessionId: 'alice-session',
        input: {
            actorPrincipalId: 'alice',
            actorSessionId: 'alice-session',
            reason: null,
            principalId: 'alice',
            generationId: 'generation-1',
            publicationKey: null,
            lastHeartbeatAtEpochMs: 1_500,
            expiresAtEpochMs: 12_000
        }
    });

    it('signals the departure of a disconnected pinned generation, stamped with the attempt clock', () => {
        const facts = { ...createMutationFacts(), attemptAtEpochMs: 2_600 };
        const computed = computeGroupMutation({ command: disconnect(), read: claimed(), facts });

        expect(validateGroupMutation({ command: disconnect(), read: claimed(), facts, computed })).toEqual([]);
        const [signal, ...rest] = departureSignals(computed);
        expect(rest).toEqual([]);
        expect(signal.deadline).toEqual({ ...departure, departedAtEpochMs: 2_600 });
        expect(signal.createdAtEpochMs).toBe(2_600);
    });

    it('signals the departure of a pinned generation its presence expiry deletes', () => {
        const read: GroupMutationRead = {
            ...claimed(),
            actorMember: null,
            actorMemberEntry: null
        };
        const facts: GroupMutationFacts = {
            ...createMutationFacts(),
            nowEpochMs: 10_000,
            attemptAtEpochMs: 10_000,
            internalAuthority: 'expiry',
            authenticatedAuthority: null
        };
        const command = toExpiryCommand(read.targetPresence!.value, 10_000);
        const computed = computeGroupMutation({ command, read, facts });

        expect(requireWrite(computed).guard.operation).toBe('delete');
        expect(departureSignals(computed).map(({ deadline }) => deadline)).toEqual([{ ...departure, departedAtEpochMs: 10_000 }]);
    });

    it('signals the departure of a pinned generation a newer connect replaces', () => {
        const read = { ...claimed(), targetClientSessions: [] };
        const computed = computeGroupMutation({ command: connect('generation-2', 1_500), read, facts: createMutationFacts() });

        expect(requireWrite(computed).guard.value).toMatchObject({ generationId: 'generation-2' });
        expect(departureSignals(computed).map(({ deadline }) => deadline)).toEqual([{ ...departure, departedAtEpochMs: 2_000 }]);
    });

    it.each([
        ['a heartbeat', heartbeat, createHeartbeatRead()],
        ['a same-generation connect', connect('generation-1', 1_000), createHeartbeatRead()],
        ['a disconnect of a generation that already ended', disconnect(), createEndedGenerationRead()]
    ])('reads no claim for %s, which ends no live generation', (_case, command, read) => {
        expect(readsTargetMoveClaim(command, read)).toBe(false);
        expect(() => computeGroupMutation({ command, read: claimed(read), facts: createMutationFacts() }))
            .toThrow('A move claim was read outside its presence scope');
    });

    it('rejects a connect that reuses the live generation id with a later connectedAt, so it ends no generation', () => {
        const command = connect('generation-1', 1_500);
        const read = { ...createHeartbeatRead(), targetClientSessions: [] };

        expect(readsTargetMoveClaim(command, read)).toBe(false);
        expect(() => computeGroupMutation({ command, read, facts: createMutationFacts() }))
            .toThrow('A generationId cannot be reused with a different connectedAtEpochMs.');
    });

    it('answers a connect that reuses the live generation id with an earlier connectedAt as a no-op', () => {
        const command = connect('generation-1', 500);
        const read = { ...createHeartbeatRead(), targetClientSessions: [] };

        expect(readsTargetMoveClaim(command, read)).toBe(false);
        expect(computeGroupMutation({ command, read, facts: createMutationFacts() }).outcome).toBe('no-op');
    });

    it.each([
        ['a heartbeat', () => computeGroupMutation({ command: heartbeat, read: createHeartbeatRead(), facts: createMutationFacts() })],
        [
            'a same-generation connect',
            () =>
                computeGroupMutation({
                    command: connect('generation-1', 1_000),
                    read: { ...createHeartbeatRead(), targetClientSessions: [] },
                    facts: createMutationFacts()
                })
        ],
        [
            'a disconnect of a stale generation',
            () => computeGroupMutation({ command: disconnect('generation-0'), read: claimed(), facts: createMutationFacts() })
        ],
        [
            'a disconnect of an account with no claim',
            () => computeGroupMutation({ command: disconnect(), read: createHeartbeatRead(), facts: createMutationFacts() })
        ],
        [
            'a disconnect of an account whose claim is for another room',
            () =>
                computeGroupMutation({
                    command: disconnect(),
                    read: { ...createHeartbeatRead(), targetMoveClaim: { ...claim, source: groupRef('other-room') } },
                    facts: createMutationFacts()
                })
        ]
    ])('signals nothing for %s', (_case, compute) => {
        expect(departureSignals(compute())).toEqual([]);
    });
});

function createEndedGenerationRead(): GroupMutationRead {
    const ended = {
        ...presenceFor('alice', 'alice-session', 'generation-1'),
        status: 'disconnected' as const,
        disconnectedAtEpochMs: 1_500,
        disconnectReason: 'closed'
    };
    return { ...createHeartbeatRead(), targetPresence: storedEntry(groupSessionStorageKey('alice-session'), ended) };
}

interface DepartureSignal {
    readonly deadline: GroupMoveDeadline;
    readonly createdAtEpochMs: number;
}

function departureSignals(computed: GroupMutationComputed): readonly DepartureSignal[] {
    if (computed.outcome !== 'write') {
        return [];
    }
    return computed.outboxWrites.map((write) => decodePersistedALMessageRow(write.entry))
        .filter((message) => message.payload.typeId === 'GROUP_MOVE_DEADLINE')
        .map((message) => ({ deadline: decodeGroupMoveDeadline(JSON.parse(message.payload.resource)), createdAtEpochMs: message.id.ts }));
}

/** The heartbeat read with an accepted layout in which Alice's session relays. */
function createRelayDrainRead(): GroupMutationRead {
    return { ...createHeartbeatRead(), acceptedLayoutRow: createRelayAcceptedLayoutRow(groupRef('pure-room'), 'alice-session') };
}

function withAcceptedLayout(
    read: GroupMutationRead,
    nextHopsBySessionId: Readonly<Record<string, readonly string[]>>,
    state: 'active' | 'removed' = 'active'
): GroupMutationRead {
    const row = createAcceptedLayoutRow(groupRef('pure-room'), nextHopsBySessionId);
    return { ...read, acceptedLayoutRow: { ...row, snapshot: { ...row.snapshot, state } } };
}

function createHeartbeatRead(): GroupMutationRead {
    const base = createMutationRead();
    const session = presenceFor('alice', 'alice-session', 'generation-1');
    return {
        ...base,
        activeMembers: null,
        activeMemberPrincipalIds: null,
        targetMember: base.actorMember,
        targetMemberEntry: base.actorMemberEntry,
        targetPresence: storedEntry(groupSessionStorageKey('alice-session'), session),
        targetAdmission: storedEntry(`${groupStorageKey()}:${storagePart('principal', 'alice')}`, {
            ...groupRef('pure-room'),
            principalId: 'alice',
            admittedSessions: [
                {
                    sessionId: 'alice-session',
                    generationId: 'generation-1',
                    generationVersion: 1_000,
                    connectedAtEpochMs: 1_000
                }
            ],
            updatedAtEpochMs: 1_000
        }),
        presenceSummary: storedEntry(groupStorageKey(), {
            ...groupRef('pure-room'),
            causalRevision: { groupRevision: 1, presenceRevision: 1 },
            activePrincipalIds: ['alice'],
            activeSessionIds: ['alice-session'],
            activeSessions: [session],
            activePrincipalCount: 1,
            activeSessionCount: 1,
            computedAtEpochMs: 1_000
        })
    };
}

function createStoredLeaseRead(expiresAtEpochMs: number): GroupMutationRead {
    const read = createHeartbeatRead();
    return {
        ...read,
        targetPresence: storedEntry(groupSessionStorageKey('alice-session'), {
            ...presenceFor('alice', 'alice-session', 'generation-1'),
            expiresAtEpochMs
        })
    };
}

/** A connect also reads the caller's live client sessions; none here admits its connection generation. */
function createConnectLeaseRead(storedExpiresAtEpochMs: number | null): GroupMutationRead {
    return {
        ...(storedExpiresAtEpochMs === null
            ? { ...createHeartbeatRead(), targetPresence: null, targetAdmission: null }
            : createStoredLeaseRead(storedExpiresAtEpochMs)),
        targetClientSessions: []
    };
}

const LEASE_INPUT = {
    actorPrincipalId: 'alice',
    actorSessionId: 'alice-session',
    reason: null,
    principalId: 'alice',
    generationId: 'generation-1',
    publicationKey: null,
    lastHeartbeatAtEpochMs: null
} as const;

function leaseConnect(expiresAtEpochMs: number | null): GroupMutationCommand {
    return createMutationCommand({
        operation: 'connectPresence',
        sessionId: 'alice-session',
        input: { ...LEASE_INPUT, connectionGenerationId: 'ws-generation-1', connectedAtEpochMs: null, expiresAtEpochMs }
    });
}

function leaseHeartbeat(expiresAtEpochMs: number | null): GroupMutationCommand {
    return createMutationCommand({
        operation: 'heartbeatPresence',
        sessionId: 'alice-session',
        input: { ...LEASE_INPUT, expiresAtEpochMs }
    });
}

async function roomWithBobSocket(connectionGenerationId: string): Promise<GroupBarrierRepository> {
    const runtime = new GroupBarrierRepository();
    await seedGrantRoom(runtime);
    await writeClientSessionRow({ runtime, principalId: 'bob', generationId: connectionGenerationId, overrides: {} });
    return runtime;
}

async function computeBobConnect(runtime: GroupBarrierRepository, connectionGenerationId: string) {
    return await computeDescriptorMutation({
        runtime,
        actorPrincipalId: 'bob',
        descriptor: mutationDescriptor({
            operation: 'connectPresence',
            scope: SCOPE,
            groupId: GRANT_ROOM,
            sessionId: 'bob-session',
            request: {
                principalId: 'bob',
                generationId: 'bob-presence-generation-1',
                connectionGenerationId,
                publicationKey: null,
                actorPrincipalId: 'bob',
                requestId: `connect-bob-${connectionGenerationId}`
            }
        }),
        nowEpochMs: SUBSCRIPTION_NOW_EPOCH_MS
    });
}

/** Alice's live row in the seeded room, ended by a WebSocket close's internal cleanup command. */
function computeAliceCleanup(toCommand: (presence: GroupPresenceSession) => GroupMutationCommand): GroupMutationComputed {
    const presence = presenceFor('alice', 'alice-session', 'generation-1');
    const seeded = createMutationRead();
    // An internal cleanup has no actor: the closing principal's member is the command's target.
    const read: GroupMutationRead = {
        ...seeded,
        actorMember: null,
        actorMemberEntry: null,
        targetMember: seeded.actorMember,
        targetMemberEntry: seeded.actorMemberEntry,
        activeMembers: null,
        targetPresence: storedEntry(groupSessionStorageKey('alice-session'), presence)
    };
    const facts: GroupMutationFacts = {
        ...createMutationFacts(),
        internalAuthority: 'session-cleanup',
        authenticatedAuthority: null
    };
    return computeGroupMutation({ command: toCommand(presence), read, facts });
}
