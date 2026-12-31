import { newALTraceId } from '@shared/al-contracts/trace/al-trace-id.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import type { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import type { PSqlSql } from '../../../postgres/p-sql-sql.ts';
import { AppInboxType, type AppInboxMessageContext } from '../../app-inbox/app-inbox-contracts.ts';
import type { AppInboxOptions } from '../../app-inbox/app-inbox-options.ts';
import type { AppInboxEntryRepository, AppInboxResultRepository } from '../../app-inbox/app-inbox-persistence-ports.ts';
import { encodeAppInboxCommand, encodeAppInboxResult } from '../../app-inbox/app-inbox-registration-codecs.ts';
import type { AppInboxQueueEntryWriter } from '../../app-inbox/client/app-inbox-queue-entry-writer.ts';
import { createAppInboxClientRuntime } from '../../app-inbox/client/create-app-inbox-client-runtime.ts';
import {
    computeAppInboxCompletion,
    validateAppInboxCompletion
} from '../../app-inbox/handler/app-inbox-completion-computation.ts';
import { createAppInboxHandlerRuntime } from '../../app-inbox/handler/app-inbox-handler-runtime.ts';
import type { AppInboxMutationTransactionWriter } from '../../app-inbox/handler/app-inbox-transaction-writer.ts';
import type { RallarTimingSink } from '../../observability/timing.ts';
import {
    computeStateEventRetention,
    validateStateEventRetention,
    type StateEventRetentionResult
} from './compute-state-event-retention.ts';
import type { PSqlStateEventRetentionRepository } from './p-sql-state-event-retention-repository.ts';
import {
    computeStateEventCutoffs,
    decodeStateEventRetentionCommand,
    toStateEventRetentionResourceId,
    type StateEventRetention
} from './state-event-retention.ts';

export namespace StateEventRetentionInboxService {
    export interface Dependencies {
        readonly inboxQueueReader: InboxQueueReader;
        readonly resourceInboxRepository: AppInboxEntryRepository;
        readonly resourceInboxResultsRepository: AppInboxResultRepository;
        readonly database: PSqlSql;
        readonly events: Pick<PSqlStateEventRetentionRepository, 'readExpiredEvents' | 'deleteEvents'>;
    }

    export interface Config {
        readonly serviceId: string;
        readonly finishedRetentionMs: number;
        readonly limits: StateEventRetention.Limits;
        readonly timing: RallarTimingSink | undefined;
        readonly options: AppInboxOptions | undefined;
        readonly wakeOwningQueue: () => void;
    }
}

/** Removes room and player events past their kept time, one page for each command. */
export class StateEventRetentionInboxService {
    private readonly events: StateEventRetentionInboxService.Dependencies['events'];
    private readonly limits: StateEventRetention.Limits;
    private readonly queueEntryWriter: AppInboxQueueEntryWriter;
    private readonly transactionWriter: AppInboxMutationTransactionWriter;

    constructor(
        dependencies: StateEventRetentionInboxService.Dependencies,
        config: StateEventRetentionInboxService.Config
    ) {
        this.events = dependencies.events;
        this.limits = config.limits;
        this.queueEntryWriter = createAppInboxClientRuntime({
            inboxQueueReader: dependencies.inboxQueueReader,
            resourceInboxRepository: dependencies.resourceInboxRepository,
            resourceInboxResultsRepository: dependencies.resourceInboxResultsRepository,
            serviceId: config.serviceId,
            defaultTopicId: AppInboxType.STATE_EVENT_RETENTION,
            timing: config.timing,
            options: config.options,
            wakeOwningQueue: config.wakeOwningQueue
        }).queueEntryWriter;
        const handlerRuntime = createAppInboxHandlerRuntime({
            inboxQueueReader: dependencies.inboxQueueReader,
            resultRepository: dependencies.resourceInboxResultsRepository,
            database: dependencies.database,
            serviceId: config.serviceId,
            finishedRetentionMs: config.finishedRetentionMs,
            timing: config.timing,
            options: config.options
        });
        this.transactionWriter = handlerRuntime.transactionWriter;
        handlerRuntime.registry.registerHandler({
            type: AppInboxType.STATE_EVENT_RETENTION,
            decodeCommand: decodeStateEventRetentionCommand,
            encodeResult: (result) => encodeAppInboxResult(result, 'State event retention result'),
            writeQueuedCommand: async (command, context) => await this.writeQueuedRetention(command, context)
        });
        handlerRuntime.registry.assertRegistrationComplete([AppInboxType.STATE_EVENT_RETENTION]);
    }

    async enqueue(command: StateEventRetention.Command): Promise<ResourceEntry> {
        return await this.queueEntryWriter.enqueue({
            type: AppInboxType.STATE_EVENT_RETENTION,
            resourceId: toStateEventRetentionResourceId(command),
            contextId: `state-event-retention:${command.table}`,
            data: encodeAppInboxCommand(command, 'State event retention command'),
            traceId: newALTraceId()
        });
    }

    private async writeQueuedRetention(
        command: StateEventRetention.Command,
        context: AppInboxMessageContext<StateEventRetentionResult>
    ): Promise<StateEventRetentionResult> {
        const cutoffs = computeStateEventCutoffs(this.limits, command.observedAtEpochMs);
        const read = { command, cutoffs, events: await this.events.readExpiredEvents(command.table, cutoffs) };
        const computed = computeStateEventRetention(read);
        const completionInput = {
            ...this.transactionWriter.readCompletionFacts(context),
            durableResult: computed.result,
            status: EntityStatus.COMPLETED
        };
        const completion = computeAppInboxCompletion(completionInput);
        const issue = validateStateEventRetention(read, computed)[0] ??
            validateAppInboxCompletion(completionInput, completion)[0];
        if (issue !== undefined) {
            throw issue.cause;
        }
        const { deletion } = computed;
        return await this.transactionWriter.writeComputedMutation(context, completion, async (transaction) => {
            if (deletion !== null) {
                await this.events.deleteEvents(transaction, deletion);
            }
        });
    }
}
