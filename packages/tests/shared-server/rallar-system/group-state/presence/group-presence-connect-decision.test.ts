import { describe, expect, it } from 'vitest';

import type { GroupStateMutationCommand, GroupStateMutationService } from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import type { GroupMutationComputed, GroupMutationRead } from '@shared-server/rallar-system/group-state/mutation/group-mutation-contracts.ts';
import { readAndComputeGroupPresenceConnect } from '@shared-server/rallar-system/group-state/presence/group-presence-service.ts';
import {
    WS_SESSION_CLOSE_HIGH_WATER_NAMESPACE,
    type WsSessionGenerationLifecycleComputed,
    type WsSessionGenerationLifecycleRead,
    type WsSessionObservation
} from '@shared-server/rallar-system/websocket/ws-session-generation-computation.ts';
import type { WsSessionGenerationLifecycleService } from '@shared-server/rallar-system/websocket/ws-session-generation-lifecycle.ts';
import type { RuntimeStateEntryValue } from '@shared-server/runtime-state/runtime-state-json-store.ts';
import type { ClientSession } from '@shared/api/client-types.ts';

const OBSERVED_IDENTITY = {
    scope: { kind: 'group', applicationId: 'ar-eye-hunter', workspaceId: 'default', principalId: 'owner' },
    sessionId: 'session-1'
} as const;

describe('group presence connect read and compute', () => {
    it('returns inactive without computing a group mutation, whatever its discarded mutation read did', async () => {
        const phases: string[] = [];
        const observations: WsSessionObservation[] = [];
        const dependencies = createDecisionDependencies({
            phases,
            observations,
            closedAtObservation: true,
            mutationReadFailure: new Error('Authenticated session is missing'),
            clientSessions: []
        });

        const outcome = await readAndComputeGroupPresenceConnect({
            command: dependencies.command,
            mutationService: dependencies.mutationService,
            sessionGenerationLifecycle: dependencies.sessionGenerationLifecycle
        });

        expect(JSON.stringify(outcome)).toBe('{"status":"inactive","sessionId":"session-1","generationId":"generation-1"}');
        expect(phases).toEqual(['lifecycle-read', 'mutation-read', 'lifecycle-closed-check']);
        // A failed read names no socket generation start; the asserted generation is carried all the same.
        expect(observations).toEqual([{ ...OBSERVED_IDENTITY, observedAtEpochMs: 1_000, connectionGenerationId: 'ws-generation-1', generation: null }]);
    });

    it('observes the presence\'s socket generation at the start its client-state row records', async () => {
        const observations: WsSessionObservation[] = [];
        const dependencies = createDecisionDependencies({
            phases: [],
            observations,
            closedAtObservation: true,
            clientSessions: [
                { generationId: 'ws-generation-0', connectedAtEpochMs: 500 },
                { generationId: 'ws-generation-1', connectedAtEpochMs: 900 }
            ]
        });

        await readAndComputeGroupPresenceConnect({
            command: dependencies.command,
            mutationService: dependencies.mutationService,
            sessionGenerationLifecycle: dependencies.sessionGenerationLifecycle
        });

        expect(observations).toEqual([{
            ...OBSERVED_IDENTITY,
            observedAtEpochMs: 1_000,
            connectionGenerationId: 'ws-generation-1',
            generation: { generationId: 'ws-generation-1', generationStartedAtEpochMs: 900 }
        }]);
    });

    it('observes no socket generation start when no client-state row holds the presence\'s generation', async () => {
        const observations: WsSessionObservation[] = [];
        const dependencies = createDecisionDependencies({
            phases: [],
            observations,
            closedAtObservation: true,
            clientSessions: [{ generationId: 'ws-generation-0', connectedAtEpochMs: 500 }]
        });

        await readAndComputeGroupPresenceConnect({
            command: dependencies.command,
            mutationService: dependencies.mutationService,
            sessionGenerationLifecycle: dependencies.sessionGenerationLifecycle
        });

        expect(observations).toEqual([{ ...OBSERVED_IDENTITY, observedAtEpochMs: 1_000, connectionGenerationId: 'ws-generation-1', generation: null }]);
    });

    it('fails with the mutation read once the session is live', async () => {
        const failure = new Error('Authenticated session is missing');
        const dependencies = createDecisionDependencies({
            phases: [],
            observations: [],
            closedAtObservation: false,
            mutationReadFailure: failure,
            clientSessions: []
        });

        await expect(readAndComputeGroupPresenceConnect({
            command: dependencies.command,
            mutationService: dependencies.mutationService,
            sessionGenerationLifecycle: dependencies.sessionGenerationLifecycle
        })).rejects.toBe(failure);
    });

    it('returns the exact computed mutation and lifecycle guard ' + 'for the handler to commit', async () => {
        const phases: string[] = [];
        const dependencies = createDecisionDependencies({
            phases,
            observations: [],
            closedAtObservation: false,
            clientSessions: []
        });

        const outcome = await readAndComputeGroupPresenceConnect({
            command: dependencies.command,
            mutationService: dependencies.mutationService,
            sessionGenerationLifecycle: dependencies.sessionGenerationLifecycle
        });

        expect(outcome).toEqual({
            status: 'ready-to-commit',
            computed: dependencies.computed,
            read: dependencies.read,
            lifecycleGuardFacts: {
                ...dependencies.lifecycleRead.identity,
                generationId: 'generation-1',
                generationStartedAtEpochMs: 1_000,
                expireAtEpochMs: 422_240
            },
            lifecycleRead: dependencies.lifecycleRead,
            lifecycleGuard: dependencies.lifecycleGuard
        });
        if (outcome.status !== 'ready-to-commit') {
            throw new Error('Expected a ready-to-commit presence decision');
        }
        expect(outcome.computed).toBe(dependencies.computed);
        expect(outcome.read).toBe(dependencies.read);
        expect(outcome.lifecycleGuard).toBe(dependencies.lifecycleGuard);
        // The mutation read starts before the lifecycle read settles: one round trip, not two.
        expect(phases).toEqual([
            'lifecycle-read',
            'mutation-read',
            'lifecycle-closed-check',
            'mutation-compute',
            'lifecycle-compute-guard'
        ]);
    });
});

interface CreateDecisionDependenciesInput {
    readonly phases: string[];
    readonly observations: WsSessionObservation[];
    readonly closedAtObservation: boolean;
    readonly mutationReadFailure?: Error;
    /** The session's client-state rows the mutation read returns. */
    readonly clientSessions: readonly Pick<ClientSession, 'generationId' | 'connectedAtEpochMs'>[];
}

interface DecisionDependencies {
    readonly command: GroupStateMutationCommand;
    readonly computed: GroupMutationComputed;
    readonly read: GroupMutationRead;
    readonly lifecycleRead: WsSessionGenerationLifecycleRead;
    readonly lifecycleGuard: WsSessionGenerationLifecycleComputed;
    readonly mutationService: GroupStateMutationService;
    readonly sessionGenerationLifecycle: WsSessionGenerationLifecycleService;
}

interface MutationServiceFixture {
    readonly computed: GroupMutationComputed;
    readonly read: GroupMutationRead;
    readonly service: GroupStateMutationService;
}

interface LifecycleServiceFixture {
    readonly lifecycleGuard: WsSessionGenerationLifecycleComputed;
    readonly lifecycleRead: WsSessionGenerationLifecycleRead;
    readonly service: WsSessionGenerationLifecycleService;
}

function createDecisionDependencies(input: CreateDecisionDependenciesInput): DecisionDependencies {
    const command = connectCommand();
    const mutation = createMutationServiceFixture(command, input);
    const lifecycle = createLifecycleServiceFixture(input);
    return {
        command,
        computed: mutation.computed,
        read: mutation.read,
        lifecycleRead: lifecycle.lifecycleRead,
        lifecycleGuard: lifecycle.lifecycleGuard,
        mutationService: mutation.service,
        sessionGenerationLifecycle: lifecycle.service
    };
}

function createMutationServiceFixture(
    command: GroupStateMutationCommand,
    input: CreateDecisionDependenciesInput
): MutationServiceFixture {
    const phases = input.phases;
    // The decision reads only the session's client-state rows; the rest of the read passes through untouched.
    const read: GroupMutationRead = {
        ...({} as GroupMutationRead),
        targetClientSessions: input.clientSessions.map((session) => toClientSessionEntry(session))
    };
    const computed = {
        outcome: 'no-op',
        receipt: {}
    } as GroupMutationComputed;
    const service: GroupStateMutationService = {
        read: async (receivedCommand) => {
            expect(receivedCommand).toBe(command);
            phases.push('mutation-read');
            if (input.mutationReadFailure !== undefined) {
                throw input.mutationReadFailure;
            }
            return read;
        },
        readWithSnapshot: async () => {
            throw new Error('A presence connect reads no group snapshot');
        },
        compute: (receivedCommand, receivedRead) => {
            expect(receivedCommand).toBe(command);
            expect(receivedRead).toBe(read);
            phases.push('mutation-compute');
            return computed;
        },
        validate: (receivedCommand, receivedRead, receivedComputed) => {
            expect(receivedCommand).toBe(command);
            expect(receivedRead).toBe(read);
            expect(receivedComputed).toBe(computed);
            phases.push('mutation-validate');
            return [];
        },
        write: async () => {
            throw new Error('The presence decision must not own the transaction write');
        }
    };
    return { computed, read, service };
}

function toClientSessionEntry(
    session: Pick<ClientSession, 'generationId' | 'connectedAtEpochMs'>
): RuntimeStateEntryValue<ClientSession> {
    const value: ClientSession = {
        applicationId: 'ar-eye-hunter',
        workspaceId: 'default',
        principalId: 'owner',
        clientInstanceId: 'owner',
        sessionId: 'session-1',
        generationId: session.generationId,
        generationVersion: 1,
        presenceState: 'online',
        transport: 'ws',
        connectionId: session.generationId,
        authenticatedAtEpochMs: session.connectedAtEpochMs,
        connectedAtEpochMs: session.connectedAtEpochMs,
        lastHeartbeatAtEpochMs: session.connectedAtEpochMs,
        expiresAtEpochMs: session.connectedAtEpochMs + 60_000,
        status: 'active',
        disconnectedAtEpochMs: null,
        disconnectReason: null
    };
    return {
        entry: {
            key: `client-session:${session.generationId}`,
            value: JSON.stringify(value),
            expireAtTimestamp: value.expiresAtEpochMs,
            updatedTimestamp: new Date(session.connectedAtEpochMs).toISOString(),
            revision: 0
        },
        value
    };
}

function createLifecycleServiceFixture(input: CreateDecisionDependenciesInput): LifecycleServiceFixture {
    const lifecycleRead = lifecycleReadFixture();
    const lifecycleGuard = lifecycleGuardFixture(lifecycleRead);
    const service: WsSessionGenerationLifecycleService = {
        read: async (identity) => {
            expect(identity).toEqual(lifecycleRead.identity);
            input.phases.push('lifecycle-read');
            return lifecycleRead;
        },
        isGenerationClosed: () => false,
        isObservedAtClosed: (observation, receivedRead) => {
            expect(receivedRead).toBe(lifecycleRead);
            input.observations.push(observation);
            input.phases.push('lifecycle-closed-check');
            return input.closedAtObservation;
        },
        computeClosed: () => {
            throw new Error('Connect does not compute a close lifecycle state');
        },
        computeConnectGuard: (facts, receivedRead) => {
            expect(facts).toEqual({
                ...lifecycleRead.identity,
                generationId: 'generation-1',
                generationStartedAtEpochMs: 1_000,
                expireAtEpochMs: 422_240
            });
            expect(receivedRead).toBe(lifecycleRead);
            input.phases.push('lifecycle-compute-guard');
            return lifecycleGuard;
        },
        write: async () => {
            throw new Error('The presence decision must not own the lifecycle write');
        }
    };
    return { lifecycleGuard, lifecycleRead, service };
}

function lifecycleReadFixture(): WsSessionGenerationLifecycleRead {
    return {
        identity: {
            scope: {
                kind: 'group',
                applicationId: 'ar-eye-hunter',
                workspaceId: 'default',
                principalId: 'owner'
            },
            sessionId: 'session-1'
        },
        key: 'group:ar-eye-hunter:default:owner:session-1',
        revision: null,
        persistedExpireAtEpochMs: null,
        state: null
    };
}

function lifecycleGuardFixture(lifecycleRead: WsSessionGenerationLifecycleRead): WsSessionGenerationLifecycleComputed {
    const state = {
        version: 3,
        status: 'open',
        ...lifecycleRead.identity,
        generationId: 'generation-1',
        generationStartedAtEpochMs: 1_000,
        expireAtEpochMs: 422_240
    } as const;
    return {
        outcome: 'insert',
        key: lifecycleRead.key,
        expectedRevision: null,
        state,
        value: JSON.stringify(state),
        row: {
            descriptor: {
                operation: 'insert',
                namespace: WS_SESSION_CLOSE_HIGH_WATER_NAMESPACE,
                key: lifecycleRead.key,
                value: JSON.stringify(state),
                expireAtTimestamp: state.expireAtEpochMs
            },
            expireAtIsoTimestamp: new Date(state.expireAtEpochMs).toISOString()
        }
    };
}

function connectCommand(): GroupStateMutationCommand {
    return {
        authorityProof: null,
        descriptor: null,
        command: {
            operation: 'connectPresence',
            aggregateRef: {
                applicationId: 'ar-eye-hunter',
                workspaceId: 'default',
                groupId: 'group-1'
            },
            commandId: 'connect-command',
            requestId: 'connect-request',
            sessionId: 'session-1',
            input: {
                principalId: 'owner',
                generationId: 'generation-1',
                connectionGenerationId: 'ws-generation-1',
                publicationKey: null,
                connectedAtEpochMs: 1_000,
                lastHeartbeatAtEpochMs: 1_000,
                expiresAtEpochMs: 61_000,
                actorPrincipalId: 'owner',
                actorSessionId: 'session-1',
                reason: null
            }
        },
        facts: {
            traceId: 'trace-group-presence-connect-decision',
            nowEpochMs: 2_000,
            attemptAtEpochMs: 2_000,
            expireAtEpochMs: 604_802_000,
            serviceId: 'server-1',
            eventId: 'event-1',
            commandHash: 'sha256:command',
            attemptCount: 1,
            resolvedJoinCode: null,
            joinCodeVerifier: null,
            internalAuthority: 'none',
            capacity: { defaultMaxMembers: null },
            authenticatedAuthority: { principalId: 'owner', sessionId: 'session-1' }
        }
    };
}
