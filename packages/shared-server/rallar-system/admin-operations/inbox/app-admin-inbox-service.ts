import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import {
    ADMIN_PRUNE_EXPIRED_CATEGORIES,
    type AdminPruneExpiredCategory,
    type AdminPruneExpiredRequest
} from '@shared/api/admin-operations-types.ts';
import type { AdminPruneEnqueueResult } from '@shared/api/admin-rooms/decode-admin-prune-result.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { EntityStatus, type Key } from '@shared/queuebox/ResourceEntry.ts';
import { Either } from '@shared/resilience/Either.ts';
import {
    TryWithExhaustedError,
    TryWithPolicy,
    tryWithPolicy
} from '@shared/resilience/try-with-policy.ts';
import type { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import {
    AppInboxType,
    type AppInboxEnqueue,
    type AppInboxExecutionMetadata
} from '../../app-inbox/app-inbox-contracts.ts';
import { toUnavailableAppInboxFailure, type AppInboxFailure } from '../../app-inbox/app-inbox-failure.ts';
import {
    DEFAULT_APP_INBOX_WAIT_JITTER_RATIO,
    DEFAULT_APP_INBOX_WAIT_MAX_ELAPSED_MSECS,
    DEFAULT_APP_INBOX_WAIT_MAX_RETRY_INTERVAL_MSECS,
    DEFAULT_APP_INBOX_WAIT_RETRY_INTERVAL_MSECS,
    type AppInboxOptions
} from '../../app-inbox/app-inbox-options.ts';
import type { AppInboxEntryRepository, AppInboxResultRepository } from '../../app-inbox/app-inbox-persistence-ports.ts';
import { encodeAppInboxCommand, encodeAppInboxResult } from '../../app-inbox/app-inbox-registration-codecs.ts';
import type { AppInboxReservationClient } from '../../app-inbox/client/app-inbox-reservation-client.ts';
import type { AppInboxResultWaiter } from '../../app-inbox/client/app-inbox-result-waiter.ts';
import { createAppInboxClientRuntime } from '../../app-inbox/client/create-app-inbox-client-runtime.ts';
import { AppInboxHandlerRegistry } from '../../app-inbox/handler/app-inbox-handler-registry.ts';
import { createAppInboxHandlerRuntime } from '../../app-inbox/handler/app-inbox-handler-runtime.ts';
import { AppInboxTransactionWriter } from '../../app-inbox/handler/app-inbox-transaction-writer.ts';
import { writeAppOutboxInsert } from '../../app-outbox/app-outbox-insert.ts';
import {
    recordRallarTiming,
    timeRallarAsync,
    type RallarTimingDetails,
    type RallarTimingEventInput,
    type RallarTimingSink
} from '../../observability/timing.ts';
import type { AdminExpiredDataPruner } from '../admin-expired-data-pruner.ts';
import { toAdminPruneExpiredOptions } from '../admin-prune-options.ts';
import { writeAdminPruneAggregate } from '../postgres/p-sql-admin-prune-repository.ts';
import {
    decodeAdminPruneAggregate,
    toAdminPruneAggregateKey,
    toAdminPruneCompletedResultForCommand
} from '../prune/admin-prune-progress.ts';
import {
    createAdminPruneCommand,
    decodeAdminPruneCommand,
    type AdminPruneCommand
} from './admin-prune-command-codec.ts';
import {
    decodeAdminPruneEnqueueResultForCommand,
    decodeAdminPruneRequest
} from './admin-prune-inbox-codec.ts';
import {
    ADMIN_APP_INBOX_TOPIC,
    assertAdminPruneQueueIdentity,
    assertAdminPruneStoredIdentity,
    assertMatchingAdminPruneIdentity,
    toAdminPruneQueueKey,
    toAdminPruneTimingIdentity,
    type AdminPruneIdempotencyIdentity,
    type AdminPruneIdempotencyIdentityInput,
    type AdminPruneTimingIdentity
} from './admin-prune-inbox-identity.ts';
import { throwOnAdminPruneValidationIssues } from './admin-prune-inbox-validation.ts';
import {
    computeAdminPruneMutation,
    validateAdminPruneMutation,
    type AdminPruneComputed,
    type AdminPruneRead
} from './compute-admin-prune-mutation.ts';

export interface AdminPruneAuthorityReaderInput {
    readonly requestedBy: string;
    readonly requestedSessionId: string;
    readonly nowEpochMs: number;
}

export interface AdminPruneAuthority {
    readonly allowed: boolean;
    readonly code: string;
}

export type AdminPruneAuthorityReader = (
    input: AdminPruneAuthorityReaderInput
) => Promise<AdminPruneAuthority>;

export interface AppAdminInboxServiceDependencies {
    readonly inboxQueueReader: InboxQueueReader;
    readonly resourceInboxRepository: AppInboxEntryRepository;
    readonly resourceInboxResultsRepository: AppInboxResultRepository;
    readonly database: PSqlSql;
    readonly pruner: Pick<AdminExpiredDataPruner, 'countExpired'>;
    readonly readAuthority: AdminPruneAuthorityReader;
    readonly wakeQueueEngine: () => void;
    readonly computeRetryExpiryAtEpochMs: (capturedAtEpochMs: number) => number;
    readonly createAdminPruneIdempotencyIdentity: (
        input: AdminPruneIdempotencyIdentityInput
    ) => AdminPruneIdempotencyIdentity;
}

export interface AppAdminInboxServiceConfig {
    readonly serviceId: string;
    readonly finishedRetentionMs: number;
    readonly pageSize: number;
    readonly timing?: RallarTimingSink;
    readonly appInbox: AppInboxOptions;
}

export interface AppAdminPruneExpiredInput {
    readonly adminSession: AuthSession;
    readonly requestId: string;
    readonly traceId: string;
    readonly request: AdminPruneExpiredRequest;
}

type AdminPruneTimingOperation = 'read' | 'compute' | 'validate' | 'semantic-identity';

/** One phase line of the prune command, under the trace of the request or the queued message it belongs to. */
interface AdminPrunePhase {
    readonly operation: AdminPruneTimingOperation;
    readonly identity: AdminPruneTimingIdentity;
    readonly traceId: string;
}

export class AppAdminInboxService {
    private readonly dependencies: AppAdminInboxServiceDependencies;
    private readonly config: AppAdminInboxServiceConfig;
    private readonly aggregateWaitPolicy: TryWithPolicy;
    private readonly reservationClient: AppInboxReservationClient;
    private readonly resultWaiter: AppInboxResultWaiter;
    private readonly handlers: AppInboxHandlerRegistry;
    private readonly transactionWriter: AppInboxTransactionWriter;
    private readonly serviceId: string;

    constructor(dependencies: AppAdminInboxServiceDependencies, config: AppAdminInboxServiceConfig) {
        const clientRuntime = createAppInboxClientRuntime({
            inboxQueueReader: dependencies.inboxQueueReader,
            resourceInboxRepository: dependencies.resourceInboxRepository,
            resourceInboxResultsRepository: dependencies.resourceInboxResultsRepository,
            serviceId: config.serviceId,
            defaultTopicId: ADMIN_APP_INBOX_TOPIC,
            timing: config.timing,
            options: config.appInbox,
            wakeOwningQueue: dependencies.wakeQueueEngine
        });
        this.reservationClient = clientRuntime.reservationClient;
        this.resultWaiter = clientRuntime.resultWaiter;
        const handlerRuntime = createAppInboxHandlerRuntime({
            inboxQueueReader: dependencies.inboxQueueReader,
            resultRepository: dependencies.resourceInboxResultsRepository,
            database: dependencies.database,
            serviceId: config.serviceId,
            finishedRetentionMs: config.finishedRetentionMs,
            timing: config.timing,
            options: config.appInbox
        });
        this.handlers = handlerRuntime.registry;
        this.transactionWriter = handlerRuntime.transactionWriter;
        this.serviceId = config.serviceId;
        this.dependencies = dependencies;
        this.config = config;
        this.aggregateWaitPolicy = createWaitPolicy('app-inbox:admin-prune-aggregate', config.appInbox);
        this.handlers.registerHandler({
            type: AppInboxType.ADMIN_PRUNE_EXPIRED,
            decodeCommand: decodeAdminPruneCommand,
            encodeResult: (result) => encodeAppInboxResult(result, 'Admin prune AppInbox result'),
            writeQueuedCommand: async (command, context) => await this.pruneExpiredCommand(command, context)
        });
        this.handlers.assertRegistrationComplete([AppInboxType.ADMIN_PRUNE_EXPIRED]);
    }

    async pruneExpired(
        input: AppAdminPruneExpiredInput
    ): Promise<Either<AppInboxFailure, AdminPruneEnqueueResult>> {
        const normalizedRequest = decodeAdminPruneRequest(input.request);
        const identity = this.dependencies.createAdminPruneIdempotencyIdentity({
            requestId: input.requestId,
            requestedBy: input.adminSession.clientId,
            requestedSessionId: input.adminSession.sessionId,
            categories: normalizedRequest.categories,
            appData: normalizedRequest.appData,
            dryRun: normalizedRequest.dryRun
        });
        this.recordPhase(
            { operation: 'semantic-identity', identity, traceId: input.traceId },
            { semanticHash: identity.semanticHash }
        );

        const key = toAdminPruneQueueKey(identity);
        const reservation = await this.reservationClient.reserveMaterializedEntry(
            {
                type: AppInboxType.ADMIN_PRUNE_EXPIRED,
                topicId: key.topicId,
                resourceId: key.resourceId,
                contextId: key.contextId,
                senderId: identity.requestedBy,
                traceId: input.traceId,
                data: null
            },
            async () => await this.createMaterializedPruneEntry(identity, key)
        );
        const command = decodeAdminPruneCommand(reservation.enqueue.data);
        assertAdminPruneStoredIdentity(key, reservation.enqueue, command);
        assertMatchingAdminPruneIdentity(identity, command);
        const enqueued = await this.resultWaiter.waitForResult<AdminPruneEnqueueResult>(
            reservation,
            (value) => decodeAdminPruneEnqueueResultForCommand(value, command)
        );
        if (enqueued.left !== undefined || command.dryRun) {
            return enqueued;
        }
        return await this.waitForAggregate(command);
    }

    private async createMaterializedPruneEntry(
        identity: AdminPruneIdempotencyIdentity,
        key: Key
    ): Promise<AppInboxEnqueue> {
        const capturedAtEpochMs = this.config.appInbox.nowEpochMs?.() ?? Date.now();
        const command = await createAdminPruneCommand({
            jobId: identity.jobId,
            requestedBy: identity.requestedBy,
            requestedSessionId: identity.requestedSessionId,
            capturedAtEpochMs,
            expireAtEpochMs: this.dependencies.computeRetryExpiryAtEpochMs(capturedAtEpochMs),
            dryRun: identity.dryRun,
            categories: identity.categories,
            appData: identity.appData,
            pageSize: this.config.pageSize
        });
        return {
            type: AppInboxType.ADMIN_PRUNE_EXPIRED,
            topicId: key.topicId,
            resourceId: key.resourceId,
            contextId: key.contextId,
            senderId: command.requestedSessionId,
            data: encodeAppInboxCommand(command, 'Admin prune AppInbox command')
        };
    }

    private async pruneExpiredCommand(
        value: AdminPruneCommand,
        context: AppInboxExecutionMetadata
    ): Promise<AdminPruneEnqueueResult> {
        const command = decodeAdminPruneCommand(value);
        assertAdminPruneQueueIdentity(command, context);

        const phase = { identity: toAdminPruneTimingIdentity(command), traceId: context.message.id.traceId };
        const read = await this.timeAdminPrunePhase(
            { ...phase, operation: 'read' },
            async () => await this.read(command, context)
        );
        const computed = await this.timeAdminPrunePhase(
            { ...phase, operation: 'compute' },
            () => Promise.resolve(computeAdminPruneMutation(read))
        );
        const issues = await this.timeAdminPrunePhase(
            { ...phase, operation: 'validate' },
            () => Promise.resolve(validateAdminPruneMutation(read, computed))
        );
        throwOnAdminPruneValidationIssues(issues);

        const result = await this.transactionWriter.writeComputedMutation(
            context,
            computed.completion,
            async (transaction) => await this.write(transaction, computed)
        );
        if (!command.dryRun) {
            this.dependencies.wakeQueueEngine();
        }
        return result;
    }

    private async read(
        command: AdminPruneCommand,
        context: AppInboxExecutionMetadata
    ): Promise<AdminPruneRead> {
        const nowEpochMs = this.config.appInbox.nowEpochMs?.() ?? Date.now();
        const countPairs = ADMIN_PRUNE_EXPIRED_CATEGORIES.map(async (category) => {
            const count = command.categories.includes(category)
                ? await this.dependencies.pruner.countExpired(category, toAdminPruneExpiredOptions(command))
                : 0;
            return [category, count] as const;
        });
        const [pairs, authority] = await Promise.all([
            Promise.all(countPairs),
            this.dependencies.readAuthority({
                requestedBy: command.requestedBy,
                requestedSessionId: command.requestedSessionId,
                nowEpochMs
            })
        ]);
        const expiredRows: Record<AdminPruneExpiredCategory, number> = {
            'runtime-state': 0,
            'resource-inbox': 0,
            'resource-inbox-results': 0,
            'app-data': 0
        };
        for (const [category, count] of pairs) {
            expiredRows[category] = count;
        }
        return {
            command,
            expiredRows,
            authority,
            nowEpochMs,
            serviceId: this.serviceId,
            traceId: context.message.id.traceId,
            completionFacts: this.transactionWriter.readCompletionFacts(context)
        };
    }

    private async write(transaction: PSqlSql, computed: AdminPruneComputed): Promise<void> {
        for (const outboxWrite of computed.outboxWrites) {
            await writeAppOutboxInsert(transaction, outboxWrite);
        }
        if (computed.aggregateWrite !== null) {
            await writeAdminPruneAggregate(transaction, computed.aggregateWrite);
        }
    }

    private async waitForAggregate(
        command: AdminPruneCommand
    ): Promise<Either<AppInboxFailure, AdminPruneEnqueueResult>> {
        try {
            const entry = await tryWithPolicy(async () => {
                const entry = await this.dependencies.resourceInboxResultsRepository.findByKey(
                    toAdminPruneAggregateKey(command.jobId)
                );
                if (entry === undefined || entry.status !== EntityStatus.COMPLETED) {
                    throw new Error('Admin prune aggregate is pending');
                }
                return entry;
            }, this.aggregateWaitPolicy);
            return Either.ofRight(toAdminPruneCompletedResultForCommand(
                decodeAdminPruneAggregate(JSON.parse(entry.resource)),
                command
            ));
        }
        catch (error) {
            if (error instanceof TryWithExhaustedError) {
                return Either.ofLeft(toUnavailableAppInboxFailure());
            }
            throw error;
        }
    }

    private async timeAdminPrunePhase<T>(phase: AdminPrunePhase, action: () => Promise<T>): Promise<T> {
        return await timeRallarAsync(this.config.timing, this.toPhaseEvent(phase), action);
    }

    private recordPhase(phase: AdminPrunePhase, details: RallarTimingDetails): void {
        recordRallarTiming({
            sink: this.config.timing,
            event: { ...this.toPhaseEvent(phase), details },
            status: 'ok',
            durationMs: 0
        });
    }

    private toPhaseEvent(phase: AdminPrunePhase): RallarTimingEventInput {
        return {
            component: 'admin-prune-inbox',
            operation: phase.operation,
            serviceId: this.serviceId,
            requestId: phase.identity.requestId,
            traceId: phase.traceId,
            principalId: phase.identity.requestedBy,
            sessionId: phase.identity.requestedSessionId
        };
    }
}

function createWaitPolicy(label: string, options: AppInboxOptions): TryWithPolicy {
    return TryWithPolicy.defaults()
        .label(label)
        .maxElapsedMsecs(options.waitMaxElapsedMsecs ?? DEFAULT_APP_INBOX_WAIT_MAX_ELAPSED_MSECS)
        .retryIntervalMsecs(options.waitRetryIntervalMsecs ?? DEFAULT_APP_INBOX_WAIT_RETRY_INTERVAL_MSECS)
        .maxRetryIntervalMsecs(
            options.waitMaxRetryIntervalMsecs ?? DEFAULT_APP_INBOX_WAIT_MAX_RETRY_INTERVAL_MSECS
        )
        .jitterRatio(options.waitJitterRatio ?? DEFAULT_APP_INBOX_WAIT_JITTER_RATIO);
}
