import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import type { RtcDeadLinkReportRequest } from '@shared/rtc/rtc-dead-link-report-request.ts';
import type { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import type { PSqlSql } from '../../../postgres/p-sql-sql.ts';
import { AppInboxType, type AppInboxMessageContext } from '../../app-inbox/app-inbox-contracts.ts';
import type { AppInboxOptions } from '../../app-inbox/app-inbox-options.ts';
import type { AppInboxEntryRepository, AppInboxResultRepository } from '../../app-inbox/app-inbox-persistence-ports.ts';
import { encodeAppInboxCommand, encodeAppInboxResult } from '../../app-inbox/app-inbox-registration-codecs.ts';
import { GROUP_STATE_APP_INBOX_TOPIC } from '../../app-inbox/app-inbox-topics.ts';
import type { AppInboxQueueEntryWriter } from '../../app-inbox/client/app-inbox-queue-entry-writer.ts';
import { createAppInboxClientRuntime } from '../../app-inbox/client/create-app-inbox-client-runtime.ts';
import { createAppInboxHandlerRuntime } from '../../app-inbox/handler/app-inbox-handler-runtime.ts';
import type { AppInboxMutationTransactionWriter } from '../../app-inbox/handler/app-inbox-transaction-writer.ts';
import { GroupMutationAuthorizationError } from '../../group-state/group-mutation-authority.ts';
import type { GroupStateService } from '../../group-state/group-state-service-contracts.ts';
import type { RallarTimingSink } from '../../observability/timing.ts';
import {
    computeRtcDeadLinkReport,
    validateRtcDeadLinkReport,
    type RtcDeadLinkReportResult
} from './compute-rtc-dead-link-report.ts';
import {
    createRtcDeadLinkReportAuthority,
    readReportingSession,
    verifyRtcDeadLinkReportAuthority
} from './rtc-dead-link-report-authority.ts';
import {
    decodeRtcDeadLinkReportCommand,
    toRtcDeadLinkReportQueueIdentity,
    type RtcDeadLinkReportCommand
} from './rtc-dead-link-report-command.ts';
import type { RtcDeadLinkReportRepository } from './rtc-dead-link-report-repository.ts';

export namespace RtcDeadLinkReportInboxService {
    export interface Dependencies {
        readonly inboxQueueReader: InboxQueueReader;
        readonly resourceInboxRepository: AppInboxEntryRepository;
        readonly resourceInboxResultsRepository: AppInboxResultRepository;
        readonly database: PSqlSql;
        readonly groupStateService: Pick<GroupStateService, 'readIssuedAuthSession'>;
        readonly reports: Pick<RtcDeadLinkReportRepository, 'readReport' | 'writeAcceptance'>;
        readonly nowEpochMs: () => number;
    }

    export interface Config {
        readonly serviceId: string;
        readonly finishedRetentionMs: number;
        readonly timing: RallarTimingSink | undefined;
        readonly options: AppInboxOptions | undefined;
        readonly wakeOwningQueue: () => void;
    }

    export interface EnqueueInput {
        readonly request: RtcDeadLinkReportRequest;
        readonly alSenderId: string;
        readonly traceId: string;
    }
}

/** A page's report of its own dead link: the one path from its WebSocket message to its rows. */
export class RtcDeadLinkReportInboxService {
    private readonly dependencies: RtcDeadLinkReportInboxService.Dependencies;
    private readonly queueEntryWriter: AppInboxQueueEntryWriter;
    private readonly transactionWriter: AppInboxMutationTransactionWriter;
    private readonly wakeQueues: () => void;

    constructor(
        dependencies: RtcDeadLinkReportInboxService.Dependencies,
        config: RtcDeadLinkReportInboxService.Config
    ) {
        this.dependencies = dependencies;
        this.wakeQueues = config.wakeOwningQueue;
        this.queueEntryWriter = createAppInboxClientRuntime({
            inboxQueueReader: dependencies.inboxQueueReader,
            resourceInboxRepository: dependencies.resourceInboxRepository,
            resourceInboxResultsRepository: dependencies.resourceInboxResultsRepository,
            serviceId: config.serviceId,
            defaultTopicId: GROUP_STATE_APP_INBOX_TOPIC,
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
            type: AppInboxType.RTC_DEAD_LINK_REPORT,
            decodeCommand: decodeRtcDeadLinkReportCommand,
            encodeResult: (result) => encodeAppInboxResult(result, 'RTC dead-link report result'),
            writeQueuedCommand: async (command, context) => await this.writeQueuedReport(command, context)
        });
        handlerRuntime.registry.assertRegistrationComplete([AppInboxType.RTC_DEAD_LINK_REPORT]);
    }

    /** Refuses another session's report before it is queued, so that it cannot take the real reporter's identity. */
    async enqueue(input: RtcDeadLinkReportInboxService.EnqueueInput): Promise<ResourceEntry> {
        const { request, alSenderId, traceId } = input;
        if (alSenderId !== request.reporterSessionId) {
            throw new GroupMutationAuthorizationError('An RTC dead link is reported only by its own session.');
        }
        const session = await this.readSession(request.reporterSessionId);
        const command: RtcDeadLinkReportCommand = { ...request, reporterPrincipalId: session.clientId };
        return await this.queueEntryWriter.enqueue({
            type: AppInboxType.RTC_DEAD_LINK_REPORT,
            ...toRtcDeadLinkReportQueueIdentity(request),
            data: encodeAppInboxCommand(command, 'RTC dead-link report command'),
            authority: await createRtcDeadLinkReportAuthority(session, command),
            traceId
        });
    }

    private async writeQueuedReport(
        command: RtcDeadLinkReportCommand,
        context: AppInboxMessageContext<RtcDeadLinkReportResult>
    ): Promise<RtcDeadLinkReportResult> {
        const session = await this.readSession(command.reporterSessionId);
        await verifyRtcDeadLinkReportAuthority(session, command, context.enqueue.authority);
        const completionFacts = this.transactionWriter.readCompletionFacts(context);
        const read = await this.dependencies.reports.readReport(command, completionFacts.completedAtEpochMs);
        const input = { command, read, completionFacts, traceId: context.message.id.traceId };
        const computed = computeRtcDeadLinkReport(input);
        const validationIssue = validateRtcDeadLinkReport(input, computed)[0];
        if (validationIssue !== undefined) {
            throw validationIssue.cause;
        }
        const { acceptance } = computed;
        const result = await this.transactionWriter.writeComputedMutation(
            context,
            computed.completion,
            async (transaction) => {
                if (acceptance !== null) {
                    await this.dependencies.reports.writeAcceptance(transaction, acceptance);
                }
            }
        );
        if (acceptance !== null) {
            this.wakeQueues();
        }
        return result;
    }

    private async readSession(reporterSessionId: string) {
        return await readReportingSession({
            groupStateService: this.dependencies.groupStateService,
            reporterSessionId,
            nowEpochMs: this.dependencies.nowEpochMs()
        });
    }
}
