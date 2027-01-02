import { newALTraceId } from '@shared/al-contracts/trace/al-trace-id.ts';
import type { QuickJoinGroupResult } from '@shared/api/mutation/group-quick-join.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { toGroupGuestSeatExpiryCommand, type GroupGuestSeatDeadline } from '../schedule/group-guest-seat-deadline.ts';
import { toGuestBookingCommand, type GuestBookingCommand } from '../schedule/reservations/guest-booking-command.ts';

import type { AdminRoomCloseResponse } from '@shared/api/admin-moderation/admin-room-close-response.ts';
import type { PSqlSql } from '../../../postgres/p-sql-sql.ts';
import {
    AppInboxType,
    toAppInboxCommandAttempt,
    type AppInboxEnqueue,
    type AppInboxEnqueueInput,
    type AppInboxMessageContext
} from '../../app-inbox/app-inbox-contracts.ts';
import { type AppInboxFailure } from '../../app-inbox/app-inbox-failure.ts';
import type { AppInboxOptions } from '../../app-inbox/app-inbox-options.ts';
import type { AppInboxEntryRepository, AppInboxResultRepository } from '../../app-inbox/app-inbox-persistence-ports.ts';
import { encodeAppInboxCommand, encodeAppInboxResult } from '../../app-inbox/app-inbox-registration-codecs.ts';
import { GROUP_STATE_APP_INBOX_TOPIC } from '../../app-inbox/app-inbox-topics.ts';
import type { AppInboxCommandClient } from '../../app-inbox/client/app-inbox-command-client.ts';
import type { AppInboxQueueEntryWriter } from '../../app-inbox/client/app-inbox-queue-entry-writer.ts';
import { createAppInboxClientRuntime } from '../../app-inbox/client/create-app-inbox-client-runtime.ts';
import {
    computeAppInboxCompletion,
    validateAppInboxCompletion
} from '../../app-inbox/handler/app-inbox-completion-computation.ts';
import { AppInboxHandlerRegistry } from '../../app-inbox/handler/app-inbox-handler-registry.ts';
import { createAppInboxHandlerRuntime } from '../../app-inbox/handler/app-inbox-handler-runtime.ts';
import { AppInboxTransactionWriter } from '../../app-inbox/handler/app-inbox-transaction-writer.ts';
import type { IssuedAuthSession } from '../../auth/persistence/auth-session-types.ts';
import type { GroupFormationGroupMutationSink } from '../../observability/formation-metrics.ts';
import type { RallarTimingSink } from '../../observability/timing.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import type { JsonWireValue } from '../../protocol/json-wire-identity.ts';
import {
    registerGroupClosureInbox,
    submitGroupClosure,
    type GroupClosureRequest
} from '../closure/group-closure-inbox.ts';
import { GroupMutationAuthorizationError } from '../group-mutation-authority.ts';
import type {
    AuthorizedGroupMutation,
    GroupStateService,
    GroupStateWritten
} from '../group-state-service-contracts.ts';
import type { GroupMoveDeadline } from '../move/group-move-deadline.ts';
import {
    registerGroupMoveInbox,
    submitGroupMove,
    toGroupMoveDeadlineEnqueue,
    type GroupMoveInboxRequest
} from '../move/group-move-inbox.ts';
import type { GroupMutationCommand } from '../mutation/group-mutation-contracts.ts';
import {
    toGroupGuestAdmissionCommand,
    type GroupGuestAdmission
} from '../mutation/membership/group-guest-admission.ts';
import {
    toTemporaryGroupCreationCommand,
    type TemporaryGroupCreation
} from '../mutation/membership/temporary-group-creation.ts';
import {
    toGroupSessionCleanupEnqueue,
    writeGroupSessionCleanup
} from '../presence/group-presence-service.ts';
import type {
    GroupPresenceSessionCleanupAppInboxPayload
} from '../presence/group-presence-session-cleanup-app-inbox-payload.ts';
import {
    decodeGroupPresenceSessionCleanupAppInboxPayload
} from '../presence/group-presence-session-cleanup-app-inbox-payload.ts';
import { decodeGroupQuickJoinCommand, decodeQuickJoinGroupResult } from '../quick-join/group-quick-join-codec.ts';
import type { GroupQuickJoinCommand, GroupQuickJoinInput } from '../quick-join/group-quick-join-contracts.ts';
import { registerGroupRetentionInbox, toGroupRetentionEnqueue } from '../retention/group-retention-inbox.ts';
import type { GroupRetentionService } from '../retention/group-retention-service.ts';
import { decodeGroupStateAppInboxCommand } from './decode-group-state-app-inbox-command.ts';
import {
    GROUP_MUTATION_INBOX_TYPES,
    isAuthenticatedGroupMutationEnqueue,
    type AuthenticatedGroupMutationEnqueue
} from './group-state-inbox-contracts.ts';
import {
    GroupStateInboxHandler,
    type GroupStateInboxResultReader
} from './group-state-inbox-handler.ts';
import { decodeGroupStateInboxDurableResult, decodeGroupStateWritten } from './group-state-inbox-result-codec.ts';
import type { GroupStateInboxDurableResult } from './group-state-inbox-result.ts';
import type { GroupSystemCommandSubmission } from './group-system-command-submission.ts';
import { timeGroupStatePhase, type GroupStatePhaseTiming } from './time-group-state-phase.ts';
import { toAuthenticatedGroupMutationQueueKey } from './to-authenticated-group-mutation-queue-key.ts';
import { toGroupMutationDescriptor } from './to-group-mutation-descriptor.ts';
import { toGroupSystemCommandEnqueue } from './to-group-system-command-enqueue.ts';

export namespace GroupStateInboxService {
    export interface Dependencies {
        readonly inboxQueueReader: InboxQueueReader;
        readonly resourceInboxRepository: AppInboxEntryRepository;
        readonly resourceInboxResultsRepository: AppInboxResultRepository;
        readonly database: PSqlSql;
        readonly groupStateService: GroupStateService;
        readonly resultReader: GroupStateInboxResultReader;
    }

    export interface Config {
        readonly serviceId: string;
        readonly finishedRetentionMs: number;
        readonly timing?: RallarTimingSink;
        readonly options?: AppInboxOptions;
        readonly wakeOwningQueue?: () => void;
        readonly formationMetrics?: GroupFormationGroupMutationSink;
    }
}

export class GroupStateInboxService {
    private readonly commandClient: AppInboxCommandClient;
    private readonly queueEntryWriter: AppInboxQueueEntryWriter;
    private readonly handlers: AppInboxHandlerRegistry;
    private readonly transactionWriter: AppInboxTransactionWriter;
    private readonly groupStateInboxHandler: GroupStateInboxHandler;
    private readonly wakeQueue?: () => void;
    private readonly serviceId: string;
    private readonly nowEpochMs: () => number;
    private readonly timing: RallarTimingSink | undefined;

    public readonly groupStateService: GroupStateService;

    constructor(
        dependencies: GroupStateInboxService.Dependencies,
        config: GroupStateInboxService.Config
    ) {
        const clientRuntime = createAppInboxClientRuntime({
            inboxQueueReader: dependencies.inboxQueueReader,
            resourceInboxRepository: dependencies.resourceInboxRepository,
            resourceInboxResultsRepository: dependencies.resourceInboxResultsRepository,
            serviceId: config.serviceId,
            defaultTopicId: GROUP_STATE_APP_INBOX_TOPIC,
            timing: config.timing,
            options: config.options,
            wakeOwningQueue: config.wakeOwningQueue
        });
        this.commandClient = clientRuntime.commandClient;
        this.queueEntryWriter = clientRuntime.queueEntryWriter;
        const handlerRuntime = createAppInboxHandlerRuntime({
            inboxQueueReader: dependencies.inboxQueueReader,
            resultRepository: dependencies.resourceInboxResultsRepository,
            database: dependencies.database,
            serviceId: config.serviceId,
            finishedRetentionMs: config.finishedRetentionMs,
            timing: config.timing,
            options: config.options
        });
        this.handlers = handlerRuntime.registry;
        this.transactionWriter = handlerRuntime.transactionWriter;
        this.groupStateService = dependencies.groupStateService;
        this.wakeQueue = config.wakeOwningQueue;
        this.serviceId = config.serviceId;
        this.nowEpochMs = config.options?.nowEpochMs ?? Date.now;
        this.timing = config.timing;
        this.groupStateInboxHandler = new GroupStateInboxHandler({
            mutationService: this.groupStateService,
            sessionGenerationLifecycle: this.groupStateService.sessionGenerationLifecycle,
            resultReader: dependencies.resultReader,
            transactionWriter: this.transactionWriter,
            getAttemptsWaitingBehind: (running) => dependencies.inboxQueueReader.getAttemptsWaitingBehind(running),
            observeSnapshot: (snapshot) => this.groupStateService.observeSnapshot(snapshot),
            publicationTiming: config.timing === undefined
                ? undefined
                : { sink: config.timing, serviceId: config.serviceId },
            wakeQueue: this.wakeQueue,
            formationMetrics: config.formationMetrics,
            nowEpochMs: this.nowEpochMs
        });
        this.registerMessageHandlers();
        this.handlers.assertRegistrationComplete([
            ...GROUP_MUTATION_INBOX_TYPES,
            AppInboxType.GROUP_QUICK_JOIN,
            AppInboxType.GROUP_MOVE,
            AppInboxType.GROUP_MOVE_EXPIRE,
            AppInboxType.GROUP_RETENTION_RECONCILE,
            AppInboxType.GROUP_CLOSE
        ]);
    }

    async enqueueGroupRetention(command: GroupRetentionService.Command): Promise<ResourceEntry> {
        return await this.queueEntryWriter.enqueue({
            ...toGroupRetentionEnqueue(this.groupStateService.retention.capture(command)),
            traceId: newALTraceId()
        });
    }

    async enqueueExpiredPresenceSessions(atEpochMs: number): Promise<number> {
        const ingresses = await this.groupStateService.captureExpiredPresenceMutationIngresses(atEpochMs);
        for (const ingress of ingresses) {
            await this.queueEntryWriter.enqueue({
                ...toGroupSystemCommandEnqueue(AppInboxType.GROUP_PRESENCE_EXPIRE, ingress),
                traceId: newALTraceId()
            });
        }
        return ingresses.length;
    }

    async enqueueFormationCriterionCommand(
        { command, atEpochMs, traceId }: GroupSystemCommandSubmission
    ): Promise<void> {
        const ingress = await this.groupStateService.captureFormationCriterionMutationIngress(command, atEpochMs);
        await this.queueEntryWriter.enqueue({
            ...toGroupSystemCommandEnqueue(AppInboxType.GROUP_FORMATION_CRITERION, ingress),
            traceId
        });
    }

    async enqueueFormationAutomationCommand(
        { command, atEpochMs, traceId }: GroupSystemCommandSubmission
    ): Promise<void> {
        const ingress = await this.groupStateService.captureFormationAutomationMutationIngress(command, atEpochMs);
        await this.queueEntryWriter.enqueue({
            ...toGroupSystemCommandEnqueue(AppInboxType.GROUP_FORMATION_AUTOMATION, ingress),
            traceId
        });
    }

    async enqueueTopologyPublicationCommand(
        { command, atEpochMs, traceId }: GroupSystemCommandSubmission
    ): Promise<void> {
        const ingress = await this.groupStateService.captureTopologyPublicationMutationIngress(command, atEpochMs);
        await this.queueEntryWriter.enqueue({
            ...toGroupSystemCommandEnqueue(AppInboxType.GROUP_TOPOLOGY_PUBLICATION, ingress),
            traceId
        });
    }

    async enqueueSessionSeatSettlement({ command, atEpochMs, traceId }: GroupSystemCommandSubmission): Promise<void> {
        const ingress = await this.groupStateService.captureSessionSeatDeadlineMutationIngress(command, atEpochMs);
        await this.queueEntryWriter.enqueue({
            ...toGroupSystemCommandEnqueue(AppInboxType.GROUP_SESSION_SEATS_SETTLE, ingress),
            traceId
        });
    }

    async enqueueTimelineSettlement({ command, atEpochMs, traceId }: GroupSystemCommandSubmission): Promise<void> {
        const ingress = await this.groupStateService.captureTimelineDeadlineMutationIngress(command, atEpochMs);
        await this.queueEntryWriter.enqueue({
            ...toGroupSystemCommandEnqueue(AppInboxType.GROUP_TIMELINE_SETTLE, ingress),
            traceId
        });
    }

    async enqueueActivationStatusCommand({ command, atEpochMs, traceId }: GroupSystemCommandSubmission): Promise<void> {
        const ingress = await this.groupStateService.captureActivationStatusMutationIngress(command, atEpochMs);
        await this.queueEntryWriter.enqueue({
            ...toGroupSystemCommandEnqueue(AppInboxType.GROUP_ACTIVATION_STATUS, ingress),
            traceId
        });
    }

    /** With a due time, the cleanup runs no sooner. */
    async enqueueGroupSessionCleanup(
        input: GroupPresenceSessionCleanupAppInboxPayload,
        dueAtEpochMs?: number
    ): Promise<number> {
        const enqueue = { ...toGroupSessionCleanupEnqueue(input, this.serviceId), traceId: newALTraceId() };
        await (dueAtEpochMs === undefined
            ? this.queueEntryWriter.enqueue(enqueue)
            : this.queueEntryWriter.enqueueDueAt(enqueue, dueAtEpochMs));
        return 1;
    }

    /**
     * The route's request is authorized and its ingress facts are captured at enqueue; the reservation stores the
     * winner's facts, so every attempt and replay of the queued command reuses them.
     */
    async writeAuthenticatedGroupEntryUntilCompletion(
        enqueue: AuthenticatedGroupMutationEnqueue,
        authority: IssuedAuthSession
    ): Promise<Either<AppInboxFailure, GroupStateInboxDurableResult>> {
        const data = encodeAppInboxCommand(enqueue.data, 'Group mutation AppInbox command');
        const authorized = await this.authorizeAuthenticatedGroupMutation(enqueue, authority);
        const { traceId, ...command } = enqueue;
        const received: AppInboxEnqueue = {
            ...command,
            authority: encodeAppInboxCommand(authorized, 'Group mutation AppInbox authority'),
            data
        };
        const storedPlaceholder: AppInboxEnqueue = {
            type: received.type,
            topicId: toAuthenticatedGroupMutationQueueKey(received).topicId,
            resourceId: received.resourceId,
            contextId: received.contextId,
            senderId: received.senderId,
            data: null
        };
        const placeholder: AppInboxEnqueueInput = { ...storedPlaceholder, traceId };
        // Captured before the reservation's transaction opens; only the winner's facts are stored and reused.
        const materialized: AppInboxEnqueue = {
            ...storedPlaceholder,
            authority: encodeAppInboxCommand(
                await this.groupStateService.captureAppInboxMutationIngress(
                    authorized.descriptor,
                    authorized.authorityProof
                ),
                'Group mutation AppInbox authority'
            ),
            data: received.data
        };
        return await this.commandClient.reserveMaterializedAndWaitForResult(
            { received, placeholder, materialize: async () => materialized },
            (value) => decodeGroupStateInboxDurableResult(value, enqueue.type)
        );
    }

    async writeGuestAdmissionUntilCompletion(
        input: GroupGuestAdmission & Readonly<{ traceId: string; }>
    ): Promise<Either<AppInboxFailure, GroupStateWritten>> {
        return await this.writeGuestCommandUntilCompletion(toGroupGuestAdmissionCommand(input), input.traceId);
    }

    async writeGuestBookingUntilCompletion(input: GuestBookingCommand & { readonly traceId: string; }) {
        return await this.writeGuestCommandUntilCompletion(toGuestBookingCommand(input), input.traceId);
    }

    async writeTemporaryGroupCreationUntilCompletion(
        input: TemporaryGroupCreation & Readonly<{ traceId: string; }>
    ): Promise<Either<AppInboxFailure, GroupStateWritten>> {
        return await this.writeGuestCommandUntilCompletion(toTemporaryGroupCreationCommand(input), input.traceId);
    }

    private async writeGuestCommandUntilCompletion(
        command: GroupMutationCommand,
        traceId: string
    ): Promise<Either<AppInboxFailure, GroupStateWritten>> {
        const ingress = await this.groupStateService.captureGuestMembershipMutationIngress(command, this.nowEpochMs());
        const received = {
            ...toGroupSystemCommandEnqueue(AppInboxType.GROUP_GUEST_ADMIT, ingress),
            topicId: GROUP_STATE_APP_INBOX_TOPIC,
            resourceId: command.commandId
        };
        return await this.commandClient.reserveMaterializedAndWaitForResult({
            received,
            placeholder: { ...received, data: null, authority: null, traceId },
            materialize: async () => received
        }, decodeGroupStateWritten);
    }

    async enqueueGuestSeatExpiry(deadline: GroupGuestSeatDeadline, traceId: string): Promise<void> {
        const ingress = await this.groupStateService.captureGuestMembershipMutationIngress(
            toGroupGuestSeatExpiryCommand(deadline),
            this.nowEpochMs()
        );
        await this.queueEntryWriter.enqueue({
            ...toGroupSystemCommandEnqueue(AppInboxType.GROUP_GUEST_EXPIRE, ingress),
            traceId
        });
    }

    async enqueueGroupMoveDeadline(command: GroupMoveDeadline, traceId: string): Promise<ResourceEntry> {
        return await this.queueEntryWriter.enqueue({ ...toGroupMoveDeadlineEnqueue(command, this.serviceId), traceId });
    }

    async writeGroupMoveUntilCompletion(input: GroupMoveInboxRequest, authority: IssuedAuthSession) {
        return await submitGroupMove({
            input,
            authority,
            service: this.groupStateService.move,
            client: this.commandClient
        });
    }

    /** Closes a room for an administrator: everyone leaves it, and nobody can join it again. */
    async closeGroupUntilCompletion(
        request: GroupClosureRequest,
        administrator: IssuedAuthSession
    ): Promise<Either<AppInboxFailure, AdminRoomCloseResponse>> {
        return await submitGroupClosure({
            request,
            administrator,
            service: this.groupStateService.closure,
            client: this.commandClient,
            nowEpochMs: this.nowEpochMs
        });
    }

    async writeQuickJoinUntilCompletion(
        input: GroupQuickJoinInput,
        authority: IssuedAuthSession
    ): Promise<Either<AppInboxFailure, QuickJoinGroupResult>> {
        const command = this.groupStateService.quickJoin.authorize(input, authority);
        const received: AppInboxEnqueue = {
            type: AppInboxType.GROUP_QUICK_JOIN,
            topicId: GROUP_STATE_APP_INBOX_TOPIC,
            resourceId: command.requestId,
            contextId: `quick-join:${
                computeSha256CanonicalJson({ scope: input.scope, principalId: authority.clientId })
            }`,
            senderId: authority.clientId,
            data: encodeAppInboxCommand(command, 'Quick Join command')
        };
        return await this.commandClient.reserveMaterializedAndWaitForResult({
            received,
            placeholder: { ...received, traceId: input.traceId, data: null },
            materialize: async () => ({
                ...received,
                authority: encodeAppInboxCommand(
                    await this.groupStateService.quickJoin.capture(command, authority),
                    'Quick Join ingress'
                )
            })
        }, (value) => decodeQuickJoinGroupResult(value, command));
    }

    private async writeQueuedQuickJoin(
        command: GroupQuickJoinCommand,
        context: AppInboxMessageContext<QuickJoinGroupResult>
    ): Promise<QuickJoinGroupResult> {
        const service = this.groupStateService.quickJoin;
        const timing: GroupStatePhaseTiming = {
            timing: this.timing,
            component: 'group-quick-join',
            serviceId: this.serviceId,
            requestId: command.requestId,
            traceId: context.message.id.traceId,
            scope: command.scope,
            groupId: undefined,
            principalId: command.actorPrincipalId,
            sessionId: command.actorSessionId,
            attempt: context.entry.dequeueAudit.attempts
        };
        const read = await timeGroupStatePhase(
            timing,
            'read',
            () => service.read(context.enqueue.authority, toAppInboxCommandAttempt(context))
        );
        if (!jsonEquals(command, read.command)) {
            throw new GroupMutationAuthorizationError('Quick Join ingress and command differ');
        }
        const computed = await timeGroupStatePhase(timing, 'compute', () => service.compute(read));
        await timeGroupStatePhase(timing, 'validate', () => {
            const mutationIssue = service.validate(read, computed)[0];
            if (mutationIssue) {
                throw mutationIssue.cause;
            }
        });
        const completionInput = {
            ...this.transactionWriter.readCompletionFacts(context),
            durableResult: computed.result,
            status: EntityStatus.COMPLETED
        };
        const completion = computeAppInboxCompletion(completionInput);
        const issue = validateAppInboxCompletion(completionInput, completion)[0];
        if (issue) {
            throw issue.cause;
        }
        const result = await timeGroupStatePhase(timing, 'write', () =>
            this.transactionWriter.writeComputedMutation(
                context,
                completion,
                (transaction) => service.write(transaction, computed)
            ));
        this.wakeQueue?.();
        if (result.status === 'joined') {
            await this.groupStateService.observeSnapshot(result.snapshot);
        }
        return result;
    }

    private async authorizeAuthenticatedGroupMutation(
        enqueue: AuthenticatedGroupMutationEnqueue,
        authority: IssuedAuthSession
    ): Promise<AuthorizedGroupMutation> {
        if (!isAuthenticatedGroupMutationEnqueue(enqueue)) {
            throw new GroupMutationAuthorizationError(
                'App inbox type is not an authenticated group mutation.'
            );
        }
        return await this.groupStateService.authorizeMutation(toGroupMutationDescriptor(enqueue), authority);
    }

    private registerMessageHandlers(): void {
        registerGroupMoveInbox(this.handlers, {
            service: this.groupStateService.move,
            timing: this.timing,
            serviceId: this.serviceId,
            transactionWriter: this.transactionWriter,
            wakeQueue: this.wakeQueue
        });
        registerGroupClosureInbox(this.handlers, {
            service: this.groupStateService.closure,
            transactionWriter: this.transactionWriter,
            wakeQueue: this.wakeQueue
        });
        registerGroupRetentionInbox(this.handlers, {
            service: this.groupStateService.retention,
            transactionWriter: this.transactionWriter,
            wakeQueue: this.wakeQueue,
            timing: this.timing,
            serviceId: this.serviceId
        });
        this.handlers.registerHandler({
            type: AppInboxType.GROUP_QUICK_JOIN,
            decodeCommand: decodeGroupQuickJoinCommand,
            encodeResult: (result: QuickJoinGroupResult) => encodeAppInboxResult(result, 'Quick Join result'),
            writeQueuedCommand: async (command, context) => await this.writeQueuedQuickJoin(command, context)
        });
        this.registerGroupMutationHandlers();
        this.handlers.registerHandler({
            type: AppInboxType.GROUP_PRESENCE_SESSION_CLEANUP,
            decodeCommand: decodeGroupPresenceSessionCleanupAppInboxPayload,
            encodeResult: (result) => encodeAppInboxResult(result, 'Group cleanup AppInbox result'),
            writeQueuedCommand: async (payload, context) =>
                await writeGroupSessionCleanup({
                    facts: payload,
                    attemptCount: context.entry.dequeueAudit.attempts,
                    laneNowEpochMs: this.nowEpochMs(),
                    context,
                    groupStateService: this.groupStateService,
                    transactionWriter: this.transactionWriter,
                    wakeQueue: this.wakeQueue
                })
        });
    }
    private registerGroupMutationHandlers(): void {
        const encodeGroupStateResult = (result: GroupStateInboxDurableResult) =>
            encodeAppInboxResult(result, 'Group state AppInbox result');
        const writeGroupStateMutation = async (
            _command: JsonWireValue,
            context: AppInboxMessageContext<GroupStateInboxDurableResult>
        ) => {
            const result = await this.groupStateInboxHandler.writeQueuedGroupStateMutation(context);
            if ('status' in result && (result.status === 'created' || result.status === 'ok')) {
                await this.groupStateService.observeSnapshot(result.result.snapshot);
            }
            return result;
        };
        for (
            const type of GROUP_MUTATION_INBOX_TYPES.filter(
                (candidate) => candidate !== AppInboxType.GROUP_PRESENCE_SESSION_CLEANUP
            )
        ) {
            this.handlers.registerHandler({
                type,
                decodeCommand: (value) => decodeGroupStateAppInboxCommand(type, value),
                encodeResult: encodeGroupStateResult,
                writeQueuedCommand: writeGroupStateMutation
            });
        }
    }
}
