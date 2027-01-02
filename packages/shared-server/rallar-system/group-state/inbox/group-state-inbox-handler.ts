import { toGroupLayoutIdentity, type GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type {
    GroupEvent,
    GroupRef,
    GroupSnapshot
} from '@shared/api/group-types.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { GroupFormationMutationOutcome } from '@shared/rtc/group-formation-metrics.ts';
import { writeTogetherInPSqlTransaction } from '../../../postgres/write-together-in-p-sql-transaction.ts';
import { toAppInboxCommandAttempt, type AppInboxMessageContext } from '../../app-inbox/app-inbox-contracts.ts';
import {
    computeAppInboxCompletion,
    validateAppInboxCompletion,
    type AppInboxCompletionComputed,
    type AppInboxCompletionInput
} from '../../app-inbox/handler/app-inbox-completion-computation.ts';
import type { AppInboxTransactionWriter } from '../../app-inbox/handler/app-inbox-transaction-writer.ts';
import type { GroupFormationGroupMutationSink } from '../../observability/formation-metrics.ts';
import { nowMs, recordRallarTiming, type RallarTimingSink } from '../../observability/timing.ts';
import type { WsSessionGenerationLifecycleComputed } from '../../websocket/ws-session-generation-computation.ts';
import { validateWsSessionConnectGuard } from '../../websocket/ws-session-generation-computation.ts';
import type { WsSessionGenerationLifecycleService } from '../../websocket/ws-session-generation-lifecycle.ts';
import type {
    GroupMutationIngress,
    GroupStateMutationCommand,
    GroupStateMutationService
} from '../group-state-service-contracts.ts';
import { GroupMutationIdempotencyConflictError } from '../group-state-service.ts';
import type {
    GroupMutationCommand,
    GroupMutationComputed,
    GroupMutationRead
} from '../mutation/group-mutation-contracts.ts';
import { toGroupMutationRejectionError } from '../mutation/group-mutation-result.ts';
import {
    isCommittableGroupMutation,
    type CommittableGroupMutationComputed
} from '../mutation/is-committable-group-mutation.ts';
import {
    readAndComputeGroupPresenceConnect,
    type GroupPresenceConnectOutcome,
    type InactiveGroupPresenceResult
} from '../presence/group-presence-service.ts';
import {
    computeGroupJoinCompanions,
    type GroupJoinCompanionComputed
} from './compute-group-join-companions.ts';
import { decodeGroupStateInboxAuthority } from './decode-group-state-inbox-authority.ts';
import { GroupJoinCompanions } from './group-join-companions.ts';
import {
    computeGroupStateInboxResult,
    isReceiptResultOperation,
    validateGroupStateInboxResult,
    type ComputeGroupStateInboxResultInput,
    type GroupStateInboxDurableResult,
    type GroupStateInboxResultComputation,
    type GroupStateInboxResultComputed,
    type GroupStateInboxResultReadConflict
} from './group-state-inbox-result.ts';
import { toGroupStateMutationCommand } from './to-group-state-mutation-command.ts';

export interface GroupStateInboxResultReader {
    readEvent(ref: GroupRef, eventId: string): Promise<GroupEvent | undefined>;
}

/** A timing sink and the service its lines name. */
export interface GroupStateInboxTiming {
    readonly sink: RallarTimingSink;
    readonly serviceId: string;
}

interface PlannedLayoutPromotionAttempt {
    readonly command: Extract<GroupMutationCommand, { operation: 'applyPlannedLayout'; }>;
    readonly read: GroupMutationRead;
    readonly computed: GroupMutationComputed;
    readonly startedAtMs: number;
    /** The trace of the publication message whose attempt promotes the layout. */
    readonly traceId: string;
}

export interface GroupStateInboxHandlerDependencies {
    readonly mutationService: GroupStateMutationService;
    readonly sessionGenerationLifecycle: WsSessionGenerationLifecycleService;
    readonly resultReader: GroupStateInboxResultReader;
    readonly transactionWriter: Pick<
        AppInboxTransactionWriter,
        'readCompletionFacts' | 'readEntryCompletionFacts' | 'writeComputedMutation'
    >;
    readonly getAttemptsWaitingBehind: GroupJoinCompanions.Dependencies['getAttemptsWaitingBehind'];
    readonly observeSnapshot: (snapshot: GroupSnapshot) => Promise<GroupSnapshot>;
    /** Present while the service is timed; a layout promotion attempt then reports as `group-topology-publication`. */
    readonly publicationTiming: GroupStateInboxTiming | undefined;
    readonly wakeQueue?: () => void;
    readonly formationMetrics?: GroupFormationGroupMutationSink;
    readonly nowEpochMs: () => number;
}

interface ToPlannedLayoutPromotionAttemptInput {
    readonly command: GroupStateMutationCommand;
    readonly read: GroupMutationRead;
    readonly computed: GroupMutationComputed;
    readonly startedAtMs: number;
}

interface CommitGroupStateMutationInput {
    readonly context: AppInboxMessageContext<GroupStateInboxDurableResult>;
    readonly command: GroupStateMutationCommand;
    readonly computed: CommittableGroupMutationComputed;
    readonly durableResult: GroupStateInboxDurableResult;
    readonly completion: AppInboxCompletionComputed<GroupStateInboxDurableResult>;
    readonly lifecycleGuard?: WsSessionGenerationLifecycleComputed;
    /** A layout promotion's timing line, recorded once its transaction committed. */
    readonly promotion?: PlannedLayoutPromotionAttempt;
    /** Waiting joins of the same room, in the order they enter it after this command. */
    readonly companions: readonly GroupJoinCompanionComputed[];
}

interface GroupStateInboxResultRead {
    readonly mutationRead: GroupMutationRead;
    readonly currentSnapshot: GroupSnapshot | undefined;
    readonly recordedEvent: GroupEvent | undefined;
}

export class GroupStateInboxHandler {
    private readonly dependencies: GroupStateInboxHandlerDependencies;
    private readonly joinCompanions: GroupJoinCompanions;

    constructor(dependencies: GroupStateInboxHandlerDependencies) {
        this.dependencies = dependencies;
        this.joinCompanions = new GroupJoinCompanions(dependencies);
    }

    /** The queued command carries the ingress its enqueue captured; every attempt reuses those facts. */
    async writeQueuedGroupStateMutation(
        context: AppInboxMessageContext<GroupStateInboxDurableResult>
    ): Promise<GroupStateInboxDurableResult | InactiveGroupPresenceResult> {
        return await this.writeCapturedMutation(context, decodeGroupStateInboxAuthority(context.enqueue.authority));
    }

    private async writeCapturedMutation(
        context: AppInboxMessageContext<GroupStateInboxDurableResult>,
        ingress: GroupMutationIngress
    ): Promise<GroupStateInboxDurableResult | InactiveGroupPresenceResult> {
        const command = toGroupStateMutationCommand(
            ingress,
            toAppInboxCommandAttempt(context),
            this.dependencies.nowEpochMs()
        );
        if (command.command.operation === 'connectPresence') {
            return await this.writePresenceConnect(context, command);
        }
        const startedAtMs = nowMs();
        const resultRead = await this.readResultFacts(command);
        const computed = this.dependencies.mutationService.compute(command, resultRead.mutationRead);
        const promotion = toPlannedLayoutPromotionAttempt({
            command,
            read: resultRead.mutationRead,
            computed,
            startedAtMs
        });
        if (!isCommittableGroupMutation(computed)) {
            this.assertMutationValid(command, resultRead.mutationRead, computed);
            if (promotion !== undefined) {
                this.recordPlannedLayoutPromotion(promotion);
            }
            throwNonCommittableMutation(command, computed);
        }
        const resultInput = {
            command,
            read: resultRead.mutationRead,
            computed,
            currentSnapshot: resultRead.currentSnapshot,
            recordedEvent: resultRead.recordedEvent
        } as const;
        const result = computeGroupStateInboxResult(resultInput);
        const inboxResult = requireGroupStateInboxResult(result);
        const durableResult = inboxResult.durableResult;
        const completionInput = this.readCompletionInput(context, durableResult);
        const completion = computeAppInboxCompletion(completionInput);
        this.assertMutationValid(command, resultRead.mutationRead, computed);
        this.assertInboxResultValid(resultInput, result);
        this.assertCompletionValid(completionInput, completion);
        const companions = await this.readAndComputeJoinCompanions(context, resultInput, inboxResult);
        return await this.commitMutation({
            context,
            command,
            computed,
            durableResult,
            completion,
            promotion,
            companions
        });
    }

    private async readAndComputeJoinCompanions(
        context: AppInboxMessageContext<GroupStateInboxDurableResult>,
        { command, read, computed }: ComputeGroupStateInboxResultInput,
        result: GroupStateInboxResultComputed
    ): Promise<readonly GroupJoinCompanionComputed[]> {
        if (command.command.operation !== 'joinGroup' || computed.outcome !== 'write' || result.kind !== 'group') {
            return [];
        }
        const leader = { command, read, computed, snapshot: result.snapshot };
        const waiting = await this.joinCompanions.read({ entry: context.entry, telemetry: context.attemptTelemetry });
        return computeGroupJoinCompanions({ leader, waiting, mutationService: this.dependencies.mutationService });
    }

    private async writePresenceConnect(
        context: AppInboxMessageContext<GroupStateInboxDurableResult>,
        command: GroupStateMutationCommand
    ): Promise<GroupStateInboxDurableResult | InactiveGroupPresenceResult> {
        const outcome = await readAndComputeGroupPresenceConnect({
            command,
            mutationService: this.dependencies.mutationService,
            sessionGenerationLifecycle: this.dependencies.sessionGenerationLifecycle
        });
        if (outcome.status === 'inactive') {
            return await this.writeInactivePresence(context, command, outcome);
        }
        if (!isCommittableGroupMutation(outcome.computed)) {
            this.assertMutationValid(command, outcome.read, outcome.computed);
            assertPresenceConnectGuardValid(outcome);
            throwNonCommittableMutation(command, outcome.computed);
        }
        const computed = outcome.computed;
        const durableResult = computed.receipt;
        const completionInput = this.readCompletionInput(context, durableResult);
        const completion = computeAppInboxCompletion(completionInput);
        this.assertMutationValid(command, outcome.read, computed);
        assertPresenceConnectGuardValid(outcome);
        this.assertCompletionValid(completionInput, completion);
        return await this.commitMutation({
            context,
            command,
            computed,
            durableResult,
            completion,
            lifecycleGuard: outcome.lifecycleGuard,
            companions: []
        });
    }

    /** An inactive presence completes its AppInbox message and writes nothing else. */
    private async writeInactivePresence(
        context: AppInboxMessageContext<GroupStateInboxDurableResult>,
        command: GroupStateMutationCommand,
        outcome: InactiveGroupPresenceResult
    ): Promise<GroupStateInboxDurableResult | InactiveGroupPresenceResult> {
        const completionInput = this.readCompletionInput(context, outcome);
        const completion = computeAppInboxCompletion(completionInput);
        this.assertCompletionValid(completionInput, completion);
        const durableResult = await this.dependencies.transactionWriter.writeComputedMutation(
            context,
            completion,
            async () => {}
        );
        this.recordGroupMutation(command, 'rejected');
        return durableResult;
    }

    private async readResultFacts(command: GroupStateMutationCommand): Promise<GroupStateInboxResultRead> {
        if (isReceiptResultOperation(command.command.operation)) {
            const mutationRead = await this.dependencies.mutationService.read(command);
            return { mutationRead, currentSnapshot: undefined, recordedEvent: undefined };
        }
        const { read: mutationRead, currentSnapshot } = await this.dependencies.mutationService.readWithSnapshot(
            command
        );
        const receipt = mutationRead.idempotency?.value.receipt;
        const recordedEvent = receipt?.commandHash === command.facts.commandHash && receipt.eventId !== null
            ? await this.dependencies.resultReader.readEvent(command.command.aggregateRef, receipt.eventId)
            : undefined;
        return { mutationRead, currentSnapshot, recordedEvent };
    }

    private async commitMutation(
        input: CommitGroupStateMutationInput
    ): Promise<GroupStateInboxDurableResult> {
        const { command, companions } = input;
        try {
            await this.writeMutationTransaction(input);
        }
        catch (error) {
            throw this.joinCompanions.toRunningJoinError(toError(error), companions);
        }
        this.dependencies.wakeQueue?.();
        if (input.promotion !== undefined) {
            this.recordPlannedLayoutPromotion(input.promotion);
        }
        this.recordGroupMutation(command, input.computed.outcome === 'write' ? 'write' : 'noOp');
        for (const companion of companions) {
            this.recordGroupMutation(companion.command, 'write');
            await this.dependencies.observeSnapshot(companion.snapshot);
        }
        return input.durableResult;
    }

    private async writeMutationTransaction(input: CommitGroupStateMutationInput): Promise<void> {
        const { mutationService, sessionGenerationLifecycle, transactionWriter } = this.dependencies;
        const companions = input.companions.map((companion) => ({
            entry: companion.entry,
            completion: this.computeCompanionCompletion(companion)
        }));
        await transactionWriter.writeComputedMutation(
            input.context,
            { ...input.completion, companions },
            async (transaction) => {
                if (input.lifecycleGuard) {
                    await sessionGenerationLifecycle.write(transaction, input.lifecycleGuard);
                }
                if (input.computed.outcome === 'write') {
                    await writeTogetherInPSqlTransaction(
                        [input.computed, ...input.companions.map((companion) => companion.computed)],
                        (computed) => mutationService.write(transaction, computed)
                    );
                }
            }
        );
    }

    private computeCompanionCompletion(
        { entry, durableResult }: GroupJoinCompanionComputed
    ): AppInboxCompletionComputed<GroupStateInboxDurableResult> {
        const completionInput = {
            ...this.dependencies.transactionWriter.readEntryCompletionFacts(entry),
            durableResult,
            status: EntityStatus.COMPLETED
        } as const;
        const completion = computeAppInboxCompletion<GroupStateInboxDurableResult>(completionInput);
        this.assertCompletionValid(completionInput, completion);
        return completion;
    }

    private readCompletionInput<Result>(
        context: AppInboxMessageContext<Result>,
        durableResult: Result
    ): AppInboxCompletionInput<Result> {
        return {
            ...this.dependencies.transactionWriter.readCompletionFacts(context),
            durableResult,
            status: EntityStatus.COMPLETED
        } as const;
    }

    private assertCompletionValid<Result>(
        input: AppInboxCompletionInput<Result>,
        computed: AppInboxCompletionComputed<Result>
    ): void {
        const issues = validateAppInboxCompletion(input, computed);
        if (issues[0] !== undefined) {
            throw issues[0].cause;
        }
    }

    private assertMutationValid(
        command: GroupStateMutationCommand,
        read: GroupMutationRead,
        computed: GroupMutationComputed
    ): void {
        const issue = this.dependencies.mutationService.validate(command, read, computed)[0];
        if (issue !== undefined) {
            throw issue.cause;
        }
    }

    private assertInboxResultValid(
        input: ComputeGroupStateInboxResultInput,
        computed: GroupStateInboxResultComputation
    ): void {
        const issue = validateGroupStateInboxResult(input, computed)[0];
        if (issue !== undefined) {
            throw issue.cause;
        }
    }

    private recordPlannedLayoutPromotion(attempt: PlannedLayoutPromotionAttempt): void {
        const timing = this.dependencies.publicationTiming;
        if (timing === undefined) {
            return;
        }
        const { command, read, computed } = attempt;
        recordRallarTiming({
            sink: timing.sink,
            event: {
                component: 'group-topology-publication',
                operation: 'promote',
                serviceId: timing.serviceId,
                requestId: command.requestId ?? undefined,
                traceId: attempt.traceId,
                applicationId: command.aggregateRef.applicationId,
                workspaceId: command.aggregateRef.workspaceId,
                groupId: command.aggregateRef.groupId,
                details: {
                    expected: toLayoutIdentityLabel(command.input.expectedLayout),
                    planned: read.plannedLayoutRow === null
                        ? 'none'
                        : toLayoutIdentityLabel(toGroupLayoutIdentity(read.plannedLayoutRow.snapshot)),
                    outcome: toPlannedLayoutPromotionOutcome(computed),
                    rejection: computed.outcome === 'rejected' ? computed.receipt.rejection ?? undefined : undefined
                }
            },
            status: 'ok',
            durationMs: nowMs() - attempt.startedAtMs
        });
    }

    private recordGroupMutation(
        command: GroupStateMutationCommand,
        outcome: GroupFormationMutationOutcome
    ): void {
        try {
            this.dependencies.formationMetrics?.({
                operation: command.command.operation,
                outcome
            });
        }
        catch {
            // Recording must never affect group mutation behavior.
        }
    }
}

class GroupStateInboxResultReadConflictError extends Error {
    readonly code = 'runtime-state-write-conflict';

    constructor(conflict: GroupStateInboxResultReadConflict) {
        super(conflict.message);
        this.name = 'GroupStateInboxResultReadConflictError';
    }
}

function toPlannedLayoutPromotionAttempt(
    input: ToPlannedLayoutPromotionAttemptInput
): PlannedLayoutPromotionAttempt | undefined {
    const command = input.command;
    return command.command.operation === 'applyPlannedLayout'
        ? {
            command: command.command,
            read: input.read,
            computed: input.computed,
            startedAtMs: input.startedAtMs,
            traceId: command.facts.traceId
        }
        : undefined;
}

function requireGroupStateInboxResult(result: GroupStateInboxResultComputation): GroupStateInboxResultComputed {
    return result.fold(
        (conflict) => {
            throw new GroupStateInboxResultReadConflictError(conflict);
        },
        (computed) => computed
    );
}

function assertPresenceConnectGuardValid(
    outcome: Extract<GroupPresenceConnectOutcome, { status: 'ready-to-commit'; }>
): void {
    validateWsSessionConnectGuard(outcome.lifecycleGuardFacts, outcome.lifecycleRead, outcome.lifecycleGuard);
}

function throwNonCommittableMutation(
    command: GroupStateMutationCommand,
    computed: Extract<GroupMutationComputed, { outcome: 'idempotency-conflict' | 'rejected'; }>
): never {
    if (computed.outcome === 'idempotency-conflict') {
        throw new GroupMutationIdempotencyConflictError(
            command.command.commandId,
            computed.existingCommandHash,
            computed.receivedCommandHash
        );
    }
    throw toGroupMutationRejectionError(computed);
}

function toPlannedLayoutPromotionOutcome(computed: GroupMutationComputed): string {
    switch (computed.outcome) {
        case 'write':
            return computed.acceptedLayoutPromotion?.promoted === 'newer' ? 'promoted-newer' : 'promoted';
        case 'no-op':
            return 'already-applied';
        default:
            return computed.outcome;
    }
}

function toLayoutIdentityLabel(identity: GroupLayoutIdentity | null): string {
    return identity === null
        ? 'none'
        : `group=${identity.groupRevision};presence=${identity.presenceRevision};version=${identity.version};state=${identity.state}`;
}
