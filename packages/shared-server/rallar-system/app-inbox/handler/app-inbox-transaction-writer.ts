import type { ResourceInboxAttempt } from '@shared/queuebox/resource-inbox/resource-inbox-attempt-telemetry.ts';
import type { ResourceInboxCompletionNotifications } from '@shared/queuebox/resource-inbox/resource-inbox-completion-notifications.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import type { ClaimableDeadlineClaim } from '@shared/resilience/timing/run-with-claimable-deadline.ts';

import { createPSqlCounterScope } from '../../../postgres/create-p-sql-counter-scope.ts';
import type { PSqlSql, PSqlTransactionWrite } from '../../../postgres/p-sql-sql.ts';
import { runInPSqlTransaction } from '../../../postgres/run-in-p-sql-transaction.ts';
import { writeTogetherInPSqlTransaction } from '../../../postgres/write-together-in-p-sql-transaction.ts';
import { writeResourceInboxRetainedReservationFinish } from '../../../queuebox/postgres/resource-inbox-reservation-write.ts';
import { writeResourceInboxResultReplacement } from '../../../queuebox/postgres/resource-inbox-result-replacement.ts';
import { RuntimeStateWriteConflictError } from '../../../runtime-state/optimistic-runtime-state-write.ts';
import type { RallarTimingDetails, RallarTimingSink } from '../../observability/timing.ts';
import { toAppInboxEntryCompletionAwaitability } from '../app-inbox-command-identity.ts';
import {
    AppInboxAttemptDeadlineExceededError,
    AppInboxReservationConflictError,
    toAppInboxCompletionAwaitability,
    type AppInboxAttemptMetadata
} from '../app-inbox-contracts.ts';
import { toAppInboxAttemptTimingDetails } from './app-inbox-attempt-timing.ts';
import type { AppInboxCompletionComputed, AppInboxCompletionFacts } from './app-inbox-completion-computation.ts';
import { timeAppInboxPhase } from './app-inbox-phase-timing.ts';

export type AppInboxHandlerFinalization =
    | Readonly<{ state: 'pending'; }>
    | Readonly<{
        state: 'transaction-finalized';
        entry: ResourceEntry;
    }>;

export interface AppInboxMutationTransactionWriter {
    readCompletionFacts(context: AppInboxAttemptMetadata): AppInboxCompletionFacts;

    writeComputedMutation<Result>(
        context: AppInboxAttemptMetadata,
        computed: AppInboxCompletionComputed<Result>,
        write: PSqlTransactionWrite<void>
    ): Promise<Result>;
}

/** A write outside a handler attempt has no deadline to lose. */
const UNBOUNDED_ATTEMPT_DEADLINE: ClaimableDeadlineClaim = { tryClaim: () => true, isExpired: () => false };

export namespace AppInboxTransactionWriter {
    export interface Dependencies {
        readonly completionNotifications?: ResourceInboxCompletionNotifications;
        readonly database: PSqlSql;
        readonly nowEpochMs: () => number;
    }

    export interface Config {
        readonly serviceId: string;
        readonly finishedRetentionMs: number;
        readonly timing?: RallarTimingSink;
    }

    /** A claimed row that waits for the running attempt and is finished by that attempt's transaction. */
    export interface Companion<Result> {
        readonly entry: ResourceEntry;
        readonly completion: AppInboxCompletionComputed<Result>;
    }

    export interface MutationCompletion<Result> extends AppInboxCompletionComputed<Result> {
        /** Rows whose mutations the same write applies. All of them finish with the running attempt or none does. */
        readonly companions?: readonly Companion<Result>[];
    }
}

export class AppInboxTransactionWriter implements AppInboxMutationTransactionWriter {
    private readonly finalizationByContext = new WeakMap<object, AppInboxHandlerFinalization>();
    private readonly finalizedCompanions = new WeakMap<ResourceEntry, ResourceEntry>();
    private readonly deadlineByContext = new WeakMap<object, ClaimableDeadlineClaim>();
    private readonly completionNotifications: ResourceInboxCompletionNotifications | undefined;
    private readonly database: PSqlSql;
    private readonly nowEpochMs: () => number;
    private readonly config: AppInboxTransactionWriter.Config;

    constructor(
        dependencies: AppInboxTransactionWriter.Dependencies,
        config: AppInboxTransactionWriter.Config
    ) {
        this.completionNotifications = dependencies.completionNotifications;
        this.database = dependencies.database;
        this.nowEpochMs = dependencies.nowEpochMs;
        this.config = config;
    }

    /** The attempt's transaction claims the deadline just before it commits; a lost claim rolls the attempt back. */
    begin(context: AppInboxAttemptMetadata, deadline: ClaimableDeadlineClaim): void {
        this.finalizationByContext.set(context, { state: 'pending' });
        this.deadlineByContext.set(context, deadline);
    }

    read(context: AppInboxAttemptMetadata): AppInboxHandlerFinalization {
        return this.finalizationByContext.get(context) ?? { state: 'pending' };
    }

    /** The committed entry of a claimed row that another attempt's transaction finished; its own turn has nothing to do. */
    getFinalizedCompanion(entry: ResourceEntry): ResourceEntry | undefined {
        return this.finalizedCompanions.get(entry);
    }

    readCompletionFacts(context: AppInboxAttemptMetadata): AppInboxCompletionFacts {
        return this.readEntryCompletionFacts(context.entry);
    }

    /** The completion facts of an entry no handler context reached, such as a malformed message. */
    readEntryCompletionFacts(entry: ResourceEntry): AppInboxCompletionFacts {
        return {
            entry,
            completedAtEpochMs: this.nowEpochMs(),
            finishedRetentionMs: this.config.finishedRetentionMs
        };
    }

    async writeComputedMutation<Result>(
        context: AppInboxAttemptMetadata,
        computed: AppInboxTransactionWriter.MutationCompletion<Result>,
        write: PSqlTransactionWrite<void>
    ): Promise<Result> {
        await this.writeFinalizedMutation(context, computed, write);
        return computed.durableResult;
    }

    async writeComputedTerminalFailure<Result>(
        context: AppInboxAttemptMetadata,
        computed: AppInboxCompletionComputed<Result>
    ): Promise<void> {
        await this.writeFinalizedMutation(context, computed, async () => {});
    }

    async writeComputedQueueFailure<Result>(
        attempt: ResourceInboxAttempt,
        computed: AppInboxCompletionComputed<Result>
    ): Promise<void> {
        const transactionScope = this.openTransactionScope();
        await timeAppInboxPhase({
            sink: this.config.timing,
            database: transactionScope,
            event: {
                component: 'app-inbox-phase',
                operation: 'transaction',
                serviceId: this.config.serviceId,
                requestId: attempt.entry.key.resourceId,
                details: {
                    selectedLane: attempt.telemetry.selectedLane,
                    queueAgeMs: attempt.telemetry.queueAgeMs,
                    dueAgeMs: attempt.telemetry.dueAgeMs,
                    attempt: attempt.telemetry.attempt,
                    selectedDueAtEpochMs: attempt.telemetry.selectedDueAtEpochMs,
                    reservationLeaseMs: attempt.telemetry.reservationLeaseMs,
                    selectedAtEpochMs: attempt.telemetry.selectedAtEpochMs,
                    classification: 'non-retryable'
                }
            }
        }, async () =>
            await runInPSqlTransaction(transactionScope, async (transaction) => {
                await writeAppInboxCompletion(transaction, computed);
            }));
        this.completionNotifications?.publish(
            computed.finalizedEntry.key,
            toAppInboxEntryCompletionAwaitability(attempt.entry)
        );
    }

    private async writeFinalizedMutation<Result>(
        context: AppInboxAttemptMetadata,
        completion: AppInboxTransactionWriter.MutationCompletion<Result>,
        write: PSqlTransactionWrite<void>
    ): Promise<void> {
        this.ensurePending(context);
        const companions = completion.companions ?? [];
        const deadline = this.deadlineByContext.get(context) ?? UNBOUNDED_ATTEMPT_DEADLINE;
        const details = { ...this.toTimingDetails(context), companionCount: companions.length };
        await this.inTransaction(context, details, async (transaction) => {
            await write(transaction);
            await writeTogetherInPSqlTransaction(
                [completion, ...companions.map((companion) => companion.completion)],
                (computed) => writeAppInboxCompletion(transaction, computed)
            );
            if (!deadline.tryClaim()) {
                throw new AppInboxAttemptDeadlineExceededError(context.entry.key);
            }
        });
        this.finalizationByContext.set(context, {
            state: 'transaction-finalized',
            entry: completion.finalizedEntry
        });
        this.completionNotifications?.publish(
            completion.finalizedEntry.key,
            toAppInboxCompletionAwaitability(context.enqueue.type)
        );
        for (const { entry, completion: { finalizedEntry } } of companions) {
            this.finalizedCompanions.set(entry, finalizedEntry);
            this.completionNotifications?.publish(finalizedEntry.key, toAppInboxEntryCompletionAwaitability(entry));
        }
    }

    private ensurePending(context: AppInboxAttemptMetadata): void {
        const current = this.finalizationByContext.get(context);
        if (current?.state === 'transaction-finalized') {
            throw new Error('App inbox handler context is already finalized');
        }
        if (!current) {
            this.begin(context, UNBOUNDED_ATTEMPT_DEADLINE);
        }
    }

    private async inTransaction<ReturnResult>(
        context: AppInboxAttemptMetadata,
        details: RallarTimingDetails,
        write: PSqlTransactionWrite<ReturnResult>
    ): Promise<ReturnResult> {
        const transactionScope = this.openTransactionScope();
        return await timeAppInboxPhase(
            {
                sink: this.config.timing,
                database: transactionScope,
                event: {
                    component: 'app-inbox-phase',
                    operation: 'transaction',
                    serviceId: this.config.serviceId,
                    requestId: context.enqueue.resourceId,
                    traceId: context.message.id.traceId,
                    details
                }
            },
            async () =>
                await runInPSqlTransaction(
                    transactionScope,
                    async (transaction) => await write(transaction)
                )
        );
    }

    /**
     * One scope per transaction when the port counts, so its line counts this transaction's statements alone;
     * the scope opens the transaction through this writer's own handle, and times its begin only for a timing line.
     */
    private openTransactionScope(): PSqlSql {
        return this.database.getExecutorCounters
            ? createPSqlCounterScope(this.database, { timesBeginWait: this.config.timing !== undefined })
            : this.database;
    }

    private toTimingDetails(context: AppInboxAttemptMetadata): RallarTimingDetails {
        return toAppInboxAttemptTimingDetails(
            context.enqueue,
            context.entry,
            context.attemptTelemetry
        );
    }
}

async function writeAppInboxCompletion<Result>(
    transaction: PSqlSql,
    computed: AppInboxCompletionComputed<Result>
): Promise<void> {
    if (!await writeResourceInboxRetainedReservationFinish(transaction, computed.reservationFinish)) {
        throw new AppInboxReservationConflictError(computed.reservationFinish.key);
    }
    await writeResourceInboxResultReplacement(transaction, computed.resultReplacement);
    if (computed.validBefore !== null) {
        // now() is fixed at transaction start. A conditional write may have waited past the authority deadline.
        const [guard] = await transaction<readonly { live: boolean; }[]>`
            select greatest(${computed.reservationFinish.completedAt}::timestamptz, clock_timestamp())
                < ${computed.validBefore}::timestamptz as live
        `;
        if (!guard?.live) {
            throw new RuntimeStateWriteConflictError();
        }
    }
}
