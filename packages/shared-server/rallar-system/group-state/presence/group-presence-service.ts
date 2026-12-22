import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { resourceInboxRetryExpiryAtEpochMs } from '@shared/queuebox/ResourceInboxRetryPolicy.ts';
import type { PSqlSql } from '../../../postgres/p-sql-sql.ts';
import type { AppInboxEnqueue, AppInboxMessageContext } from '../../app-inbox/app-inbox-contracts.ts';
import { AppInboxType } from '../../app-inbox/app-inbox-contracts.ts';
import { encodeAppInboxCommand } from '../../app-inbox/app-inbox-registration-codecs.ts';
import {
    computeAppInboxCompletion,
    validateAppInboxCompletion,
    type AppInboxCompletionInput
} from '../../app-inbox/handler/app-inbox-completion-computation.ts';
import type { AppInboxMutationTransactionWriter } from '../../app-inbox/handler/app-inbox-transaction-writer.ts';
import {
    validateWsSessionGenerationClosed,
    type WsSessionGenerationCloseFacts,
    type WsSessionGenerationGuardFacts,
    type WsSessionGenerationLifecycleComputed,
    type WsSessionGenerationLifecycleRead,
    type WsSessionHighWaterIdentity,
    type WsSessionObservation
} from '../../websocket/ws-session-generation-computation.ts';
import type { WsSessionGenerationLifecycleService } from '../../websocket/ws-session-generation-lifecycle.ts';
import type {
    GroupStateMutationCommand,
    GroupStateMutationService,
    GroupStateService
} from '../group-state-service-contracts.ts';
import { GroupMutationIdempotencyConflictError } from '../group-state-service.ts';
import type {
    GroupMutationCommand,
    GroupMutationComputed,
    GroupMutationRead
} from '../mutation/group-mutation-contracts.ts';
import { isCommittableGroupMutation } from '../mutation/is-committable-group-mutation.ts';
import { toGroupMutationAttemptFacts } from '../mutation/to-group-mutation-attempt-facts.ts';
import type { GroupPresenceSessionCleanupAppInboxPayload } from './group-presence-session-cleanup-app-inbox-payload.ts';

export interface InactiveGroupPresenceResult {
    readonly status: 'inactive';
    readonly sessionId: string;
    readonly generationId: string;
}

export type GroupPresenceConnectOutcome =
    | InactiveGroupPresenceResult
    | Readonly<{
        status: 'ready-to-commit';
        computed: GroupMutationComputed;
        read: GroupMutationRead;
        lifecycleGuardFacts: WsSessionGenerationGuardFacts;
        lifecycleRead: WsSessionGenerationLifecycleRead;
        lifecycleGuard: WsSessionGenerationLifecycleComputed;
    }>;

interface ReadAndComputeGroupPresenceConnectInput {
    readonly command: GroupStateMutationCommand;
    readonly mutationService: GroupStateMutationService;
    readonly sessionGenerationLifecycle: WsSessionGenerationLifecycleService;
}

type ConnectPresenceOperation = Extract<GroupMutationCommand, { operation: 'connectPresence'; }>;

/** Only the pure members the calculation calls, so it can neither read nor write. */
interface ComputeGroupPresenceConnectInput {
    readonly command: GroupStateMutationCommand;
    readonly mutationService: Pick<GroupStateMutationService, 'compute'>;
    readonly sessionGenerationLifecycle: Pick<
        WsSessionGenerationLifecycleService,
        'isObservedAtClosed' | 'isGenerationRecordedClosed' | 'computeConnectGuard'
    >;
    readonly operation: ConnectPresenceOperation;
    readonly identity: WsSessionHighWaterIdentity;
    readonly lifecycleRead: WsSessionGenerationLifecycleRead;
    readonly mutationReading: PromiseSettledResult<GroupMutationRead>;
}

interface ToGroupPresenceObservationInput {
    readonly identity: WsSessionHighWaterIdentity;
    readonly observedAtEpochMs: number;
    readonly connectionGenerationId: string;
    readonly mutationReading: PromiseSettledResult<GroupMutationRead>;
}

interface AssertGroupStateMutationValidInput {
    readonly service: GroupStateMutationService;
    readonly command: GroupStateMutationCommand;
    readonly read: GroupMutationRead;
    readonly computed: GroupMutationComputed;
}

interface GroupSessionCleanupResult extends InactiveGroupPresenceResult {
    readonly affectedGroups: number;
}

interface WriteGroupSessionCleanupInput {
    readonly facts: GroupPresenceSessionCleanupAppInboxPayload;
    readonly attemptCount: number;
    readonly laneNowEpochMs: number;
    readonly context: AppInboxMessageContext<GroupSessionCleanupResult>;
    readonly groupStateService: GroupStateService;
    readonly transactionWriter: Pick<
        AppInboxMutationTransactionWriter,
        'readCompletionFacts' | 'writeComputedMutation'
    >;
    readonly wakeQueue?: () => void;
}

interface GroupSessionCleanupMutation {
    readonly command: GroupStateMutationCommand;
    readonly read: GroupMutationRead;
    readonly computed: GroupMutationComputed;
}

/**
 * One cleanup command per generation and reason, as the client disconnect it pairs with: the enqueuing server is its
 * sender, never part of its identity, so every survivor's cleanup of a lost server's generation is one entry.
 */
export function toGroupSessionCleanupEnqueue(
    input: GroupPresenceSessionCleanupAppInboxPayload,
    serviceId: string
): AppInboxEnqueue {
    const connection = input.connection;
    return {
        type: AppInboxType.GROUP_PRESENCE_SESSION_CLEANUP,
        resourceId: [
            'group-presence-session-cleanup',
            connection.authSession.sessionId,
            connection.generationId,
            input.reason
        ]
            .map(encodeURIComponent)
            .join(':'),
        contextId: connection.authSession.sessionId,
        senderId: serviceId,
        data: encodeAppInboxCommand(
            {
                connection,
                disconnectedAtEpochMs: input.disconnectedAtEpochMs,
                reason: input.reason
            } satisfies GroupPresenceSessionCleanupAppInboxPayload,
            'Group presence cleanup AppInbox command'
        )
    };
}

export async function readAndComputeGroupPresenceConnect(
    input: ReadAndComputeGroupPresenceConnectInput
): Promise<GroupPresenceConnectOutcome> {
    const operation = input.command.command;
    if (operation.operation !== 'connectPresence') {
        throw new TypeError('Group presence connect command is invalid');
    }
    const identity = toGroupHighWaterIdentity({
        scope: operation.aggregateRef,
        principalId: operation.input.principalId,
        sessionId: operation.sessionId
    });
    // Settled rather than all: a closed session is inactive whatever its discarded mutation read did.
    const [lifecycleReading, mutationReading] = await Promise.allSettled([
        input.sessionGenerationLifecycle.read(identity),
        input.mutationService.read(input.command)
    ]);
    return computeGroupPresenceConnect({
        command: input.command,
        mutationService: input.mutationService,
        sessionGenerationLifecycle: input.sessionGenerationLifecycle,
        operation,
        identity,
        lifecycleRead: requireSettledValue(lifecycleReading),
        mutationReading
    });
}

/**
 * The connect's three checks, in order, so each earlier refusal keeps its own answer: the close's time rule, then the
 * mutation compute with its generation policy, and last, for a connect both admit, the recorded close of the asserted
 * socket generation, which is inactive whatever its time.
 */
function computeGroupPresenceConnect(input: ComputeGroupPresenceConnectInput): GroupPresenceConnectOutcome {
    const { operation, lifecycleRead } = input;
    const lifecycle = input.sessionGenerationLifecycle;
    const observedAtEpochMs = operation.input.connectedAtEpochMs ?? input.command.facts.nowEpochMs;
    const observation = toGroupPresenceObservation({
        identity: input.identity,
        observedAtEpochMs,
        connectionGenerationId: operation.input.connectionGenerationId,
        mutationReading: input.mutationReading
    });
    if (lifecycle.isObservedAtClosed(observation, lifecycleRead)) {
        return toInactiveGroupPresence(operation);
    }
    const read = requireSettledValue(input.mutationReading);
    const computed = input.mutationService.compute(input.command, read);
    if (
        isCommittableGroupMutation(computed) &&
        lifecycle.isGenerationRecordedClosed(operation.input.connectionGenerationId, lifecycleRead)
    ) {
        return toInactiveGroupPresence(operation);
    }
    const lifecycleGuardFacts = {
        ...input.identity,
        generationId: operation.input.generationId,
        generationStartedAtEpochMs: observedAtEpochMs,
        expireAtEpochMs: resourceInboxRetryExpiryAtEpochMs(observedAtEpochMs)
    };
    const lifecycleGuard = lifecycle.computeConnectGuard(lifecycleGuardFacts, lifecycleRead);
    return { status: 'ready-to-commit', computed, read, lifecycleGuardFacts, lifecycleRead, lifecycleGuard };
}

function toInactiveGroupPresence(operation: ConnectPresenceOperation): InactiveGroupPresenceResult {
    return { status: 'inactive', sessionId: operation.sessionId, generationId: operation.input.generationId };
}

/**
 * The presence's socket generation starts when the session's client-state row holding it says, the instant its close
 * is dated from. Without that row, or with a failed read, its start is unknown and the close's time alone decides.
 */
function toGroupPresenceObservation(input: ToGroupPresenceObservationInput): WsSessionObservation {
    const reading = input.mutationReading;
    const session = reading.status === 'fulfilled'
        ? (reading.value.targetClientSessions ?? []).find(({ value }) =>
            value.generationId === input.connectionGenerationId
        )?.value
        : undefined;
    return {
        ...input.identity,
        observedAtEpochMs: input.observedAtEpochMs,
        generation: session === undefined
            ? null
            : { generationId: session.generationId, generationStartedAtEpochMs: session.connectedAtEpochMs }
    };
}

function requireSettledValue<Value>(result: PromiseSettledResult<Value>): Value {
    if (result.status === 'rejected') {
        throw result.reason;
    }
    return result.value;
}

export async function writeGroupSessionCleanup(
    input: WriteGroupSessionCleanupInput
): Promise<GroupSessionCleanupResult> {
    const closeFacts = toGroupCloseFacts(input.facts);
    const lifecycle = input.groupStateService.sessionGenerationLifecycle;
    const lifecycleRead = await lifecycle.read(closeFacts);
    const lifecycleComputed = lifecycle.computeClosed(closeFacts, lifecycleRead);
    const mutations = await readAndComputeGroupSessionCleanupMutations(input);
    const completionInput = toGroupSessionCleanupCompletionInput(input, mutations.length);
    const completion = computeAppInboxCompletion(completionInput);
    validateWsSessionGenerationClosed(closeFacts, lifecycleRead, lifecycleComputed);
    assertGroupSessionCleanupMutationsValid(input.groupStateService, mutations);
    const completionIssues = validateAppInboxCompletion(completionInput, completion);
    if (completionIssues[0] !== undefined) {
        throw completionIssues[0].cause;
    }
    const result = await input.transactionWriter.writeComputedMutation(
        input.context,
        completion,
        async (transaction) => {
            await lifecycle.write(transaction, lifecycleComputed);
            await writeGroupSessionCleanupMutations(transaction, input.groupStateService, mutations);
        }
    );
    input.wakeQueue?.();
    return result;
}

async function readAndComputeGroupSessionCleanupMutations(
    input: WriteGroupSessionCleanupInput
): Promise<readonly GroupSessionCleanupMutation[]> {
    const ingresses = await input.groupStateService.captureSessionCleanupMutationIngresses({
        scope: input.facts.connection.scope,
        authSession: input.facts.connection.authSession,
        principalId: input.facts.connection.principalId,
        connectionGenerationId: input.facts.connection.generationId,
        disconnectedAtEpochMs: input.facts.disconnectedAtEpochMs,
        reason: input.facts.reason
    });
    return await Promise.all(
        ingresses.map(async (ingress) => {
            const command: GroupStateMutationCommand = {
                authorityProof: ingress.authorityProof,
                descriptor: ingress.descriptor,
                command: ingress.command,
                facts: toGroupMutationAttemptFacts({
                    ingressFacts: ingress.facts,
                    attemptCount: input.attemptCount,
                    laneNowEpochMs: input.laneNowEpochMs,
                    traceId: input.context.message.id.traceId
                })
            };
            const read = await input.groupStateService.read(command);
            const computed = input.groupStateService.compute(command, read);
            return { command, read, computed };
        })
    );
}

function toGroupSessionCleanupCompletionInput(
    input: WriteGroupSessionCleanupInput,
    affectedGroups: number
): AppInboxCompletionInput<GroupSessionCleanupResult> {
    const durableResult = {
        status: 'inactive',
        sessionId: input.facts.connection.authSession.sessionId,
        generationId: input.facts.connection.generationId,
        affectedGroups
    } as const;
    return {
        ...input.transactionWriter.readCompletionFacts(input.context),
        durableResult,
        status: EntityStatus.COMPLETED
    } as const;
}

function assertGroupSessionCleanupMutationsValid(
    service: GroupStateMutationService,
    mutations: readonly GroupSessionCleanupMutation[]
): void {
    for (const mutation of mutations) {
        assertGroupStateMutationValid({
            service,
            command: mutation.command,
            read: mutation.read,
            computed: mutation.computed
        });
        if (mutation.computed.outcome === 'idempotency-conflict') {
            throw new GroupMutationIdempotencyConflictError(
                mutation.command.command.commandId,
                mutation.computed.existingCommandHash,
                mutation.computed.receivedCommandHash
            );
        }
    }
}

async function writeGroupSessionCleanupMutations(
    transaction: PSqlSql,
    service: GroupStateMutationService,
    mutations: readonly GroupSessionCleanupMutation[]
): Promise<void> {
    for (const mutation of mutations) {
        if (mutation.computed.outcome === 'write') {
            await service.write(transaction, mutation.computed);
        }
    }
}

function assertGroupStateMutationValid(input: AssertGroupStateMutationValidInput): void {
    const issue = input.service.validate(input.command, input.read, input.computed)[0];
    if (issue !== undefined) {
        throw issue.cause;
    }
}

function toGroupHighWaterIdentity(
    input: Readonly<{
        scope: Readonly<{ applicationId: string; workspaceId: string; }>;
        principalId: string;
        sessionId: string;
    }>
): WsSessionHighWaterIdentity {
    return {
        scope: {
            kind: 'group',
            applicationId: input.scope.applicationId,
            workspaceId: input.scope.workspaceId,
            principalId: input.principalId
        },
        sessionId: input.sessionId
    };
}

function toGroupCloseFacts(
    input: GroupPresenceSessionCleanupAppInboxPayload
): WsSessionGenerationCloseFacts {
    const connection = input.connection;
    return {
        ...toGroupHighWaterIdentity({
            scope: connection.scope,
            principalId: connection.principalId,
            sessionId: connection.authSession.sessionId
        }),
        generationId: connection.generationId,
        generationStartedAtEpochMs: connection.generationStartedAtEpochMs,
        disconnectedAtEpochMs: input.disconnectedAtEpochMs,
        reason: input.reason,
        expireAtEpochMs: resourceInboxRetryExpiryAtEpochMs(input.disconnectedAtEpochMs)
    };
}
