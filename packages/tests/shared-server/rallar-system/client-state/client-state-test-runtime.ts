import { toServerWsQBoxALOutboundAdmissionNamespace } from '@shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import { type IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import {
    requiresClientWrite,
    toClientStateWritten,
    type ClientStateService,
    type ClientStateWritten
} from '@shared-server/rallar-system/client-state/client-state-service-contracts.ts';
import {
    timeClientStateMutationCommit,
    timeClientStateMutationPhase,
    type ClientStateMutationTiming
} from '@shared-server/rallar-system/client-state/client-state-service-timing.ts';
import { createClientStateService } from '@shared-server/rallar-system/client-state/client-state-service.ts';
import {
    toClientMutationIssuedSessionAuthority,
    toClientMutationSystemAuthority
} from '@shared-server/rallar-system/client-state/mutation/client-mutation-authority.ts';
import { toClientMutationCommand } from '@shared-server/rallar-system/client-state/mutation/client-mutation-command.ts';
import type {
    ClientMutationAuthority,
    ClientMutationCommandInput,
    ClientMutationComputed,
    ClientMutationComputedWrite
} from '@shared-server/rallar-system/client-state/mutation/client-mutation-contracts.ts';
import {
    computeAuthorisedWsConnectMutation,
    computeClientMutation
} from '@shared-server/rallar-system/client-state/mutation/compute/compute-client-mutation.ts';
import { ClientMutationIdempotencyConflictError } from '@shared-server/rallar-system/client-state/mutation/result-validation/assert-client-mutation.ts';
import { validateClientMutationAuthorityPolicy } from '@shared-server/rallar-system/client-state/mutation/result-validation/validate-client-mutation-authority-policy.ts';
import type { RallarTimingSink } from '@shared-server/rallar-system/observability/timing.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import type { RuntimeStateOptimisticTransactionalRepositoryLike } from '@shared-server/runtime-state/runtime-state-repository.ts';
import { assertClientMutationMatchesRecompute } from '@shared-test/shared-server/assert-client-mutation-matches-recompute.ts';
import { TestClientStateEventStore } from '@shared-test/shared-server/test-client-state-event-store.ts';

import type { TestInboxRowNumbers } from '../app-inbox/test-support/create-test-inbox-row-numbers.ts';
import type { ClientStatePhaseTestDriver } from './client-state-test-driver-contracts.ts';
import {
    createClientStateTestDriverOperations,
    type ClientStateTestOperationContext,
    type TestWsTicket
} from './client-state-test-operations.ts';
import {
    captureClientStateTestOutbox,
    createClientStateTestTransaction,
    failNextClientStateTestOutboxWrite,
    getClientStateTestOutbox,
    restoreClientStateTestOutbox
} from './client-state-test-transaction.ts';

/** The WS outbound admission namespace every client-state test producer indexes its ordered rows under. */
export const TEST_WS_OUTBOUND_ADMISSION_NAMESPACE = toServerWsQBoxALOutboundAdmissionNamespace('test-qbox-server');

const TEST_AUTH_ISSUED_AT_EPOCH_MS = 0;
const TEST_AUTH_EXPIRES_AT_EPOCH_MS = 253_402_300_799_000;

interface ClientStateTestWriterInput {
    readonly runtimeRepository: RuntimeStateOptimisticTransactionalRepositoryLike;
    readonly eventStore: TestClientStateEventStore;
    readonly authSessions: AuthSessionRepository;
    readonly service: ClientStateService;
    readonly serviceId: string;
    readonly nowEpochMs: () => number;
    readonly nextSequence: () => number;
    readonly inboxRowNumbers: TestInboxRowNumbers;
    readonly mutationTiming: ClientStateMutationTiming;
}

/**
 * The driver's clocks may start near the epoch while row liveness reads the wall clock, so a session it disconnects
 * keeps the purge time it had before the retention bound existed.
 */
const SYNTHETIC_CLOCK_DISCONNECTED_SESSION_RETENTION_MS = Number.MAX_SAFE_INTEGER;

interface ClientStateTestDriverDependencies {
    readonly runtimeRepository: ClientStateTestRuntimeRepository;
    readonly now?: () => number;
    readonly serviceId: string;
    readonly timing?: RallarTimingSink;
}

interface ClientStateTestRuntimeRepository extends RuntimeStateOptimisticTransactionalRepositoryLike {
    readonly clientStateEventStore: TestClientStateEventStore;
    readonly inboxRowNumbers: TestInboxRowNumbers;
}

export type { ClientStatePhaseTestDriver } from './client-state-test-driver-contracts.ts';
export { failNextClientStateTestOutboxWrite, getClientStateTestOutbox };

export function createClientStatePhaseTestDriver(
    runtimeRepository: ClientStateTestRuntimeRepository,
    nowEpochMs: () => number,
    options: Readonly<{ serviceId?: string; timing?: RallarTimingSink; }> = {}
): ClientStatePhaseTestDriver {
    const eventStore = runtimeRepository.clientStateEventStore;
    const serviceId = options.serviceId ?? 'client-service';
    const service = createClientStateService({
        runtimeRepository,
        clientStateEventStore: eventStore,
        serviceId,
        timing: options.timing
    });
    let commandSequence = 0;
    const writeMutation = createClientStateTestMutationWriter({
        runtimeRepository,
        eventStore,
        authSessions: new AuthSessionRepository(runtimeRepository),
        service,
        serviceId,
        nowEpochMs,
        mutationTiming: { sink: options.timing, serviceId },
        nextSequence: () => ++commandSequence,
        inboxRowNumbers: runtimeRepository.inboxRowNumbers
    });
    const context: ClientStateTestOperationContext = {
        service,
        writeMutation: async (inputFactory) => await writeMutation(inputFactory, null),
        writeAuthorisedWsConnectMutation: writeMutation,
        issueTicketGenerationVersion: runtimeRepository.inboxRowNumbers.issueTicketGenerationVersion,
        nextId: () => `test-client-command-${++commandSequence}`
    };
    return createClientStateTestDriverOperations(context);
}

export function createClientStateTestDriver(
    dependencies: ClientStateTestDriverDependencies
): ClientStatePhaseTestDriver {
    return createClientStatePhaseTestDriver(
        dependencies.runtimeRepository,
        dependencies.now ?? Date.now,
        { serviceId: dependencies.serviceId, timing: dependencies.timing }
    );
}

/** Writes one command; `ticket` is the ticket an authorised WebSocket connect consumes, null for every other command. */
type ClientStateTestTicketedMutationWriter = (
    inputFactory: () => ClientMutationCommandInput,
    ticket: TestWsTicket | null
) => Promise<ClientStateWritten>;

function createClientStateTestMutationWriter(
    input: ClientStateTestWriterInput
): ClientStateTestTicketedMutationWriter {
    const attemptsByCommandId = new Map<string, number>();
    return async (inputFactory, ticket) => {
        const commandInput = inputFactory();
        const attempt = (attemptsByCommandId.get(commandInput.commandId) ?? 0) + 1;
        attemptsByCommandId.set(commandInput.commandId, attempt);
        try {
            const computed = await prepareClientStateTestMutation(input, { input: commandInput, attempt, ticket });
            if (requiresClientWrite(computed)) {
                await writeClientStateTestMutation(input, computed);
            }
            if (computed.outcome === 'idempotency-conflict') {
                throw new ClientMutationIdempotencyConflictError(
                    commandInput.commandId,
                    computed.existingCommandHash,
                    computed.receivedCommandHash
                );
            }
            attemptsByCommandId.delete(commandInput.commandId);
            return toClientStateWritten(computed);
        }
        catch (error) {
            if (!(error instanceof RuntimeStateWriteConflictError)) {
                attemptsByCommandId.delete(commandInput.commandId);
            }
            throw error;
        }
    };
}

interface ClientStateTestMutationAttempt {
    readonly input: ClientMutationCommandInput;
    readonly attempt: number;
    readonly ticket: TestWsTicket | null;
}

async function prepareClientStateTestMutation(
    context: ClientStateTestWriterInput,
    { input, attempt, ticket }: ClientStateTestMutationAttempt
): Promise<ClientMutationComputed> {
    const authority = await toTestAuthority(context.authSessions, input, context.serviceId);
    const command = toClientMutationCommand(
        input,
        {
            traceId: 'trace-client-state-test-runtime',
            nowEpochMs: context.nowEpochMs(),
            serviceId: context.serviceId,
            wsOutboundAdmissionNamespace: TEST_WS_OUTBOUND_ADMISSION_NAMESPACE,
            eventId: `test-client-event:${input.commandId}:${context.nextSequence()}`,
            attemptCount: attempt,
            inboxRowNumber: context.inboxRowNumbers.assignRowNumber(input.commandId),
            expireAtEpochMs: TEST_AUTH_EXPIRES_AT_EPOCH_MS,
            disconnectedSessionRetentionMs: SYNTHETIC_CLOCK_DISCONNECTED_SESSION_RETENTION_MS
        },
        authority
    );
    const read = await context.service.read(command);
    const compute = (): ClientMutationComputed =>
        ticket === null
            ? computeClientMutation({ command, read })
            : computeAuthorisedWsConnectMutation({ command, read, ticket });
    const computed = timeClientStateMutationPhase(
        { timing: context.mutationTiming, command, operation: 'mutation.compute' },
        compute
    );
    timeClientStateMutationPhase(
        { timing: context.mutationTiming, command, operation: 'mutation.validate' },
        () => {
            assertClientMutationMatchesRecompute({ command, read, computed }, compute());
            const issue = validateClientMutationAuthorityPolicy(command, read)[0];
            if (issue !== undefined) {
                throw issue.cause;
            }
        }
    );
    return computed;
}

async function writeClientStateTestMutation(
    context: ClientStateTestWriterInput,
    computed: ClientMutationComputedWrite
): Promise<void> {
    await timeClientStateMutationCommit(
        { timing: context.mutationTiming, writes: [computed], traceId: 'trace-client-state-test-runtime' },
        async () =>
            await context.runtimeRepository.begin(async (runtime) => {
                const outboxBefore = captureClientStateTestOutbox(context.runtimeRepository);
                const eventsBefore = [...context.eventStore.events];
                try {
                    await context.service.write(
                        createClientStateTestTransaction({
                            runtime,
                            runtimeRepository: context.runtimeRepository,
                            eventStore: context.eventStore
                        }),
                        computed
                    );
                }
                catch (error) {
                    restoreClientStateTestOutbox(context.runtimeRepository, outboxBefore);
                    context.eventStore.events.length = 0;
                    context.eventStore.events.push(...eventsBefore);
                    throw error;
                }
            })
    );
}

async function toTestAuthority(
    authSessions: AuthSessionRepository,
    input: ClientMutationCommandInput,
    serviceId: string
): Promise<ClientMutationAuthority> {
    if (input.operation === 'expireSession') {
        return toClientMutationSystemAuthority(serviceId);
    }
    const sessionId = 'sessionId' in input
        ? input.sessionId
        : (input.input.actorSessionId ?? `${input.aggregateRef.principalId}-test-authority-session`);
    const existing = await authSessions.findBySessionId(sessionId);
    if (existing) {
        return toClientMutationIssuedSessionAuthority(existing, input.aggregateRef, input.operation);
    }
    const session: IssuedAuthSession = {
        clientId: input.aggregateRef.principalId,
        accessToken: `${sessionId}-test-token`,
        username: input.aggregateRef.principalId,
        sessionId,
        issuedAtEpochMs: TEST_AUTH_ISSUED_AT_EPOCH_MS,
        expiresAtEpochMs: TEST_AUTH_EXPIRES_AT_EPOCH_MS
    };
    await authSessions.putSession(session);
    return toClientMutationIssuedSessionAuthority(session, input.aggregateRef, input.operation);
}
