import { Temporal } from '@js-temporal/polyfill';
import { AL_MESSAGE_ENVELOPE_VERSION, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import type { ClientSnapshot } from '@shared/api/client-types.ts';
import { toAppQueueKey } from '@shared/queuebox/AppQueueIdentity.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { resourceInboxRetryExpiryAtEpochMs } from '@shared/queuebox/ResourceInboxRetryPolicy.ts';
import { getScratchConnectOrder, getScratchOrderValue } from '@shared/queuebox/scratch-connect-order.ts';
import type {
    RuntimeStateGuardedBatchDelete,
    RuntimeStateGuardedBatchWrite
} from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { AppInboxAttemptMetadata } from '../../app-inbox/app-inbox-contracts.ts';
import { encodeAppInboxCommand } from '../../app-inbox/app-inbox-registration-codecs.ts';
import {
    computeAppInboxCompletion,
    type AppInboxCompletionComputed,
    type AppInboxCompletionFacts
} from '../../app-inbox/handler/app-inbox-completion-computation.ts';
import {
    computeAppOutboxInsert,
    type AppOutboxInsert
} from '../../app-outbox/app-outbox-insert.ts';
import {
    computeAuthWsTicketConsumption,
    validateAuthWsTicketConsumption,
    type AuthWsTicketConsumption,
    type AuthWsTicketConsumptionClaim,
    type AuthWsTicketConsumptionIssue,
    type AuthWsTicketConsumptionRead
} from '../../auth/ws-ticket/auth-ws-ticket-consumption.ts';
import { validateComputedProjection } from '../../computed-data-validation.ts';
import {
    combineGuardedViewPublications,
    type GuardedViewPublication
} from '../../websocket/outbox/guarded-view-publication.ts';
import {
    computeScratchOrderedClosed,
    computeScratchOrderedConnectGuard,
    isScratchOrderedConnectClosed
} from '../../websocket/scratch-ws-session-order-close.ts';
import {
    computeWsSessionConnectGuard,
    computeWsSessionGenerationClosed,
    isWsSessionGenerationClosed,
    type WsSessionGenerationCloseFacts,
    type WsSessionGenerationFacts,
    type WsSessionGenerationGuardFacts,
    type WsSessionGenerationLifecycleComputed,
    type WsSessionGenerationLifecycleRead
} from '../../websocket/ws-session-generation-computation.ts';
import {
    requiresClientWrite,
    toClientStateWritten,
    type ClientExpiredSessionPage,
    type ClientExpiredSessionPageInput,
    type ClientStateWritten
} from '../client-state-service-contracts.ts';
import type { WsConnectionHolderLease } from '../connection-holder/ws-connection-holder-lease.ts';
import {
    computeWsConnectionHolderRecorded,
    computeWsConnectionHolderReleased,
    type WsConnectionHolderRecordEntry
} from '../connection-holder/ws-connection-holder-record.ts';
import type {
    ClientMutationCommand,
    ClientMutationComputed,
    ClientMutationComputedWrite,
    ClientMutationRead
} from '../mutation/client-mutation-contracts.ts';
import { computeClientExpirySequence } from '../mutation/compute/compute-client-expiry-sequence.ts';
import { computeClientMutationNoOp } from '../mutation/compute/compute-client-mutation-result.ts';
import { computeClientMutation } from '../mutation/compute/compute-client-mutation.ts';
import { isAuthorisedWsDisconnectOfEndedGeneration } from '../mutation/compute/compute-client-session-disconnect.ts';
import { assertClientMutationInvariants } from '../mutation/result-validation/assert-client-mutation.ts';
import type {
    ClientAuthorisedWsSessionConnectAppInboxPayload,
    ClientAuthorisedWsSessionDisconnectAppInboxPayload
} from './app-client-inbox-contracts.ts';
import type {
    InactiveAuthorisedWsSessionResult,
    TicketRejectedAuthorisedWsSessionResult
} from './client-state-inbox-result-codec.ts';
import { computeAuthorisedWsConnectRuntimeBatch } from './compute-authorised-ws-connect-runtime-batch.ts';

/** An authorised WebSocket disconnect's close high-water and the holder record it releases. */
interface ClientMutationDisconnectLifecycleInput {
    readonly facts: WsSessionGenerationCloseFacts;
    readonly read: WsSessionGenerationLifecycleRead;
    readonly holderRead: WsConnectionHolderRecordEntry | null;
}

export interface CompletedClientMutationOperationComputed {
    readonly outcome: 'completed';
    readonly mutation: Exclude<ClientMutationComputed, { outcome: 'idempotency-conflict'; }>;
    readonly lifecycleComputed: WsSessionGenerationLifecycleComputed | undefined;
    /** The disconnect's delete of its generation's holder record, written after the lifecycle row. */
    readonly holderRelease: RuntimeStateGuardedBatchDelete | null;
    readonly durableResult: ClientStateWritten;
    readonly completion: AppInboxCompletionComputed<ClientStateWritten>;
    readonly writes: readonly ClientMutationComputedWrite[];
    readonly committedSnapshots: readonly ClientSnapshot[];
}

export type ClientMutationOperationComputed =
    | Readonly<{
        outcome: 'idempotency-conflict';
        mutation: Extract<ClientMutationComputed, { outcome: 'idempotency-conflict'; }>;
    }>
    | CompletedClientMutationOperationComputed;

export type AuthorisedWsConnectOperationComputed =
    | Extract<ClientMutationOperationComputed, { outcome: 'idempotency-conflict'; }>
    | Readonly<
        & Omit<Extract<ClientMutationOperationComputed, { outcome: 'completed'; }>, 'holderRelease'>
        & {
            ticketConsumption: AuthWsTicketConsumption;
            /** The ticket, lifecycle, holder-record and client rows, all written by this one statement. */
            runtimeBatch: RuntimeStateGuardedBatchWrite;
        }
    >
    | InactiveAuthorisedWsConnectComputed
    | TicketRejectedAuthorisedWsConnectComputed;

export interface InactiveAuthorisedWsConnectComputed {
    readonly outcome: 'inactive';
    /** Why the connect writes no presence; the durable result does not carry it. */
    readonly reason: 'generation-closed' | 'holder-lease-lost';
    readonly ticketConsumption: AuthWsTicketConsumption;
    readonly durableResult: InactiveAuthorisedWsSessionResult;
    readonly completion: AppInboxCompletionComputed<InactiveAuthorisedWsSessionResult>;
}

export interface TicketRejectedAuthorisedWsConnectComputed {
    readonly outcome: 'ticket-rejected';
    readonly issues: readonly AuthWsTicketConsumptionIssue[];
    readonly durableResult: TicketRejectedAuthorisedWsSessionResult;
    readonly completion: AppInboxCompletionComputed<TicketRejectedAuthorisedWsSessionResult>;
}

export interface MissingSessionDisconnectComputed {
    readonly lifecycleComputed: WsSessionGenerationLifecycleComputed;
    readonly holderRelease: RuntimeStateGuardedBatchDelete | null;
    readonly durableResult: InactiveAuthorisedWsSessionResult;
    readonly completion: AppInboxCompletionComputed<InactiveAuthorisedWsSessionResult>;
}

export type ExpiredSessionsOperationComputed =
    | Readonly<{
        outcome: 'idempotency-conflict';
        mutations: readonly ClientMutationComputed[];
    }>
    | Readonly<{
        outcome: 'completed';
        mutations: readonly Exclude<ClientMutationComputed, { outcome: 'idempotency-conflict'; }>[];
        durableResult: readonly ClientStateWritten[];
        completion: AppInboxCompletionComputed<readonly ClientStateWritten[]>;
        writes: readonly ClientMutationComputedWrite[];
        committedSnapshots: readonly ClientSnapshot[];
        successorWrite: AppOutboxInsert | null;
        viewPublication: GuardedViewPublication | null;
    }>;

export interface ClientExpiredSessionMutationRead {
    readonly command: ClientMutationCommand;
    readonly read: ClientMutationRead;
}

export interface ComputeClientMutationOperationInput {
    readonly command: ClientMutationCommand;
    readonly read: ClientMutationRead;
    readonly completionFacts: AppInboxCompletionFacts;
    readonly lifecycle: ClientMutationDisconnectLifecycleInput | undefined;
}

interface AssertClientMutationOperationInput {
    readonly command: ClientMutationCommand;
    readonly read: ClientMutationRead;
    readonly completionFacts: AppInboxCompletionFacts;
    readonly lifecycle: ClientMutationDisconnectLifecycleInput | undefined;
    readonly computed: ClientMutationOperationComputed;
}

export interface ComputeAuthorisedWsConnectOperationInput {
    readonly connection: ClientAuthorisedWsSessionConnectAppInboxPayload;
    readonly ticketClaim: AuthWsTicketConsumptionClaim;
    readonly ticketRead: AuthWsTicketConsumptionRead;
    readonly command: ClientMutationCommand;
    readonly read: ClientMutationRead;
    readonly lifecycleFacts: WsSessionGenerationFacts;
    readonly lifecycleRead: WsSessionGenerationLifecycleRead;
    readonly holderId: string;
    readonly holderLease: WsConnectionHolderLease;
    readonly holderRead: WsConnectionHolderRecordEntry | null;
    readonly completionFacts: AppInboxCompletionFacts;
}

interface AssertAuthorisedWsConnectOperationInput {
    readonly connection: ClientAuthorisedWsSessionConnectAppInboxPayload;
    readonly ticketClaim: AuthWsTicketConsumptionClaim;
    readonly ticketRead: AuthWsTicketConsumptionRead;
    readonly command: ClientMutationCommand;
    readonly read: ClientMutationRead;
    readonly lifecycleFacts: WsSessionGenerationFacts;
    readonly lifecycleRead: WsSessionGenerationLifecycleRead;
    readonly holderId: string;
    readonly holderLease: WsConnectionHolderLease;
    readonly holderRead: WsConnectionHolderRecordEntry | null;
    readonly completionFacts: AppInboxCompletionFacts;
    readonly computed: AuthorisedWsConnectOperationComputed;
}

export interface ComputeMissingSessionDisconnectInput {
    readonly commandInput: ClientAuthorisedWsSessionDisconnectAppInboxPayload;
    readonly lifecycleFacts: WsSessionGenerationCloseFacts;
    readonly lifecycleRead: WsSessionGenerationLifecycleRead;
    readonly holderRead: WsConnectionHolderRecordEntry | null;
    readonly completionFacts: AppInboxCompletionFacts;
}

interface AssertMissingSessionDisconnectInput {
    readonly commandInput: ClientAuthorisedWsSessionDisconnectAppInboxPayload;
    readonly lifecycleFacts: WsSessionGenerationCloseFacts;
    readonly lifecycleRead: WsSessionGenerationLifecycleRead;
    readonly holderRead: WsConnectionHolderRecordEntry | null;
    readonly completionFacts: AppInboxCompletionFacts;
    readonly computed: MissingSessionDisconnectComputed;
}

export interface ComputeExpiredSessionsOperationInput {
    readonly context: AppInboxAttemptMetadata;
    readonly pageInput: ClientExpiredSessionPageInput;
    readonly page: ClientExpiredSessionPage;
    readonly reads: readonly ClientExpiredSessionMutationRead[];
    readonly completionFacts: AppInboxCompletionFacts;
}

interface AssertExpiredSessionsOperationInput {
    readonly context: AppInboxAttemptMetadata;
    readonly pageInput: ClientExpiredSessionPageInput;
    readonly page: ClientExpiredSessionPage;
    readonly reads: readonly ClientExpiredSessionMutationRead[];
    readonly completionFacts: AppInboxCompletionFacts;
    readonly computed: ExpiredSessionsOperationComputed;
}

export function computeClientMutationOperation(
    input: ComputeClientMutationOperationInput
): ClientMutationOperationComputed {
    const mutation = computeClientMutation({ command: input.command, read: input.read });
    if (mutation.outcome === 'idempotency-conflict') {
        return isAuthorisedWsDisconnectOfEndedGeneration(input.command, input.read)
            ? computeEndedGenerationDisconnect(input)
            : { outcome: 'idempotency-conflict', mutation };
    }
    const lifecycleComputed = input.lifecycle === undefined
        ? undefined
        : computeScratchLifecycleClosed(input.lifecycle.facts, input.lifecycle.read);
    const durableResult = toClientStateWritten(mutation);
    return {
        outcome: 'completed',
        mutation,
        lifecycleComputed,
        holderRelease: computeWsConnectionHolderReleased(input.lifecycle?.holderRead ?? null),
        durableResult,
        completion: computeCompletion(input.completionFacts, durableResult),
        writes: requiresClientWrite(mutation) ? [mutation] : [],
        committedSnapshots: [mutation.snapshot]
    };
}

/**
 * A close of a generation an earlier close already ended, by the maintainer's ruling "Already closed = no-op": it ends
 * no row and writes no client row, event, idempotency record or lifecycle guard, so the first close's instant stands.
 * The first close released the generation's holder record; a record still there would be released as by any close.
 */
function computeEndedGenerationDisconnect(
    input: ComputeClientMutationOperationInput
): CompletedClientMutationOperationComputed {
    const mutation = computeClientMutationNoOp({ command: input.command, read: input.read, persistIdempotency: false });
    const durableResult = toClientStateWritten(mutation);
    return {
        outcome: 'completed',
        mutation,
        lifecycleComputed: undefined,
        holderRelease: computeWsConnectionHolderReleased(input.lifecycle?.holderRead ?? null),
        durableResult,
        completion: computeCompletion(input.completionFacts, durableResult),
        writes: [],
        committedSnapshots: [mutation.snapshot]
    };
}

export function assertClientMutationOperation(
    input: AssertClientMutationOperationInput
): void {
    const expected = computeClientMutationOperation(input);
    assertExactOperationComputed(
        expected,
        input.computed,
        'Client mutation operation computed'
    );
    assertClientMutationInvariants({
        command: input.command,
        read: input.read,
        computed: input.computed.mutation
    });
}

export function computeAuthorisedWsConnectOperation(
    input: ComputeAuthorisedWsConnectOperationInput
): AuthorisedWsConnectOperationComputed {
    const issues = validateAuthWsTicketConsumption(input.ticketClaim, input.ticketRead);
    if (issues.length > 0) {
        return computeTicketRejectedConnect(input, issues);
    }
    const ticketConsumption = computeAuthWsTicketConsumption(input.ticketRead);
    if (isScratchConnectGenerationClosed(input)) {
        return computeInactiveConnect(input, { reason: 'generation-closed', ticketConsumption });
    }
    if (!isHolderLeaseLive(input)) {
        return computeInactiveConnect(input, { reason: 'holder-lease-lost', ticketConsumption });
    }
    return computeAcceptedConnect(input, ticketConsumption);
}

/** SCRATCH: main's clock rule, or the order-value close rule of the prototypes. */
function isScratchConnectGenerationClosed(input: ComputeAuthorisedWsConnectOperationInput): boolean {
    if (getScratchConnectOrder() === 'clock') {
        return isWsSessionGenerationClosed(input.lifecycleFacts, input.lifecycleRead);
    }
    return isScratchOrderedConnectClosed(
        input.lifecycleFacts.generationId,
        toScratchConnectOrder(input),
        input.lifecycleRead
    );
}

/**
 * SCRATCH: the connect's order value. The counter is the stored session's number plus one (its own number on a
 * replay); the queue orders were filed beside the command by the handler from the connect's queue row.
 */
function toScratchConnectOrder(input: ComputeAuthorisedWsConnectOperationInput): number {
    if (getScratchConnectOrder() === 'counter') {
        const session = input.read.session?.value;
        return session === undefined
            ? 1
            : session.generationId === input.lifecycleFacts.generationId
            ? session.generationVersion
            : session.generationVersion + 1;
    }
    const order = getScratchOrderValue(input.command);
    if (typeof order !== 'number') {
        throw new TypeError('SCRATCH queue order: the connect command carries no order value');
    }
    return order;
}

/** SCRATCH: main's close rule, or the order-value close rule with the order the handler filed beside the facts. */
function computeScratchLifecycleClosed(
    facts: WsSessionGenerationCloseFacts,
    read: WsSessionGenerationLifecycleRead
): WsSessionGenerationLifecycleComputed {
    if (getScratchConnectOrder() === 'clock') {
        return computeWsSessionGenerationClosed(facts, read);
    }
    return computeScratchOrderedClosed(facts, getScratchOrderValue(facts) ?? null, read);
}

/** A connect whose ticket, generation and holder all admit it: its mutation and every row its batch writes. */
function computeAcceptedConnect(
    input: ComputeAuthorisedWsConnectOperationInput,
    ticketConsumption: AuthWsTicketConsumption
): AuthorisedWsConnectOperationComputed {
    const mutation = computeClientMutation({ command: input.command, read: input.read });
    if (mutation.outcome === 'idempotency-conflict') {
        return { outcome: 'idempotency-conflict', mutation };
    }
    const lifecycleGuardFacts = toWsSessionGenerationGuardFacts(
        input.connection,
        input.lifecycleFacts
    );
    const lifecycleComputed = getScratchConnectOrder() === 'clock'
        ? computeWsSessionConnectGuard(lifecycleGuardFacts, input.lifecycleRead)
        : computeScratchOrderedConnectGuard(lifecycleGuardFacts, toScratchConnectOrder(input), input.lifecycleRead);
    const durableResult = toClientStateWritten(mutation);
    const writes = requiresClientWrite(mutation) ? [mutation] : [];
    return {
        outcome: 'completed',
        mutation,
        lifecycleComputed,
        durableResult,
        completion: computeCompletion(input.completionFacts, durableResult),
        writes,
        committedSnapshots: [mutation.snapshot],
        ticketConsumption,
        runtimeBatch: computeAuthorisedWsConnectRuntimeBatch({
            ticketConsumption,
            lifecycleComputed,
            holderRecorded: computeWsConnectionHolderRecorded({
                holderId: input.holderId,
                connection: input.connection,
                expireAtEpochMs: lifecycleGuardFacts.expireAtEpochMs,
                current: input.holderRead
            }),
            writes
        })
    };
}

function computeTicketRejectedConnect(
    input: ComputeAuthorisedWsConnectOperationInput,
    issues: readonly AuthWsTicketConsumptionIssue[]
): TicketRejectedAuthorisedWsConnectComputed {
    const durableResult = {
        status: 'ticket-rejected',
        sessionId: input.connection.authSession.sessionId,
        generationId: input.connection.generationId
    } as const;
    return {
        outcome: 'ticket-rejected',
        issues,
        durableResult,
        completion: computeCompletion(input.completionFacts, durableResult)
    };
}

function computeInactiveConnect(
    input: ComputeAuthorisedWsConnectOperationInput,
    inactive: Pick<InactiveAuthorisedWsConnectComputed, 'reason' | 'ticketConsumption'>
): InactiveAuthorisedWsConnectComputed {
    const durableResult = {
        status: 'inactive',
        sessionId: input.connection.authSession.sessionId,
        generationId: input.connection.generationId
    } as const;
    return {
        outcome: 'inactive',
        reason: inactive.reason,
        ticketConsumption: inactive.ticketConsumption,
        durableResult,
        completion: computeCompletion(input.completionFacts, durableResult)
    };
}

/**
 * A connect names a holder that must still hold its lease, so that a survivor can end what it holds. A lapsing lease is
 * not live: its renewal is refused from the instant it expired.
 */
function isHolderLeaseLive(input: ComputeAuthorisedWsConnectOperationInput): boolean {
    if (input.holderLease.holderId !== input.holderId) {
        throw new TypeError('Authorised WebSocket connect read another holder\'s lease');
    }
    return input.holderLease.state === 'live';
}

export function assertAuthorisedWsConnectOperation(
    input: AssertAuthorisedWsConnectOperationInput
): void {
    const expected = computeAuthorisedWsConnectOperation(input);
    assertExactOperationComputed(
        expected,
        input.computed,
        'Authorised WebSocket client operation computed'
    );
    if (
        expected.outcome === 'inactive' || expected.outcome === 'ticket-rejected' ||
        input.computed.outcome === 'inactive' || input.computed.outcome === 'ticket-rejected'
    ) {
        return;
    }
    assertClientMutationInvariants({
        command: input.command,
        read: input.read,
        computed: input.computed.mutation
    });
}

export function computeMissingSessionDisconnect(
    input: ComputeMissingSessionDisconnectInput
): MissingSessionDisconnectComputed {
    const lifecycleComputed = computeScratchLifecycleClosed(input.lifecycleFacts, input.lifecycleRead);
    const durableResult = {
        status: 'inactive',
        sessionId: input.commandInput.connection.authSession.sessionId,
        generationId: input.commandInput.connection.generationId
    } as const;
    return {
        lifecycleComputed,
        holderRelease: computeWsConnectionHolderReleased(input.holderRead),
        durableResult,
        completion: computeCompletion(input.completionFacts, durableResult)
    };
}

export function assertMissingSessionDisconnect(
    input: AssertMissingSessionDisconnectInput
): void {
    assertExactOperationComputed(
        computeMissingSessionDisconnect(input),
        input.computed,
        'Missing-session WebSocket disconnect computed'
    );
}

export function computeExpiredSessionsOperation(
    input: ComputeExpiredSessionsOperationInput
): ExpiredSessionsOperationComputed {
    const mutations = computeClientExpirySequence(input.reads).map((attempt) => attempt.mutation);
    if (mutations.some((mutation) => mutation.outcome === 'idempotency-conflict')) {
        return { outcome: 'idempotency-conflict', mutations };
    }
    const completedMutations = mutations.filter(
        (mutation): mutation is Exclude<ClientMutationComputed, { outcome: 'idempotency-conflict'; }> =>
            mutation.outcome !== 'idempotency-conflict'
    );
    const applied = completedMutations.filter((mutation) => mutation.outcome === 'write');
    const durableResult = applied.map(toClientStateWritten);
    return {
        outcome: 'completed',
        mutations: completedMutations,
        durableResult,
        completion: computeCompletion(input.completionFacts, durableResult),
        writes: completedMutations.filter(requiresClientWrite).map((mutation) =>
            mutation.outcome === 'write'
                ? {
                    ...mutation,
                    viewPublication: null,
                    persistence: { ...mutation.persistence, outboxWrites: mutation.outbox.map(({ write }) => write) }
                }
                : mutation
        ),
        viewPublication: combineGuardedViewPublications(
            applied.map((mutation) => mutation.viewPublication)
        ),
        committedSnapshots: applied.map((mutation) => mutation.snapshot),
        successorWrite: computeExpiredSessionSuccessorWrite(input)
    };
}

export function assertExpiredSessionsOperation(
    input: AssertExpiredSessionsOperationInput
): void {
    const expected = computeExpiredSessionsOperation(input);
    assertExactOperationComputed(
        expected,
        input.computed,
        'Expired client sessions operation computed'
    );
    for (const [index, { command, read }] of computeClientExpirySequence(input.reads).entries()) {
        assertClientMutationInvariants({
            command,
            read,
            computed: input.computed.mutations[index]!
        });
    }
}

function computeExpiredSessionSuccessorWrite(
    input: Pick<ComputeExpiredSessionsOperationInput, 'context' | 'pageInput' | 'page' | 'completionFacts'>
): AppOutboxInsert | null {
    const entry = computeExpiredSessionSuccessorEntry({
        context: input.context,
        pageInput: input.pageInput,
        nextAfterKey: input.page.nextAfterKey,
        createdAtEpochMs: input.completionFacts.completedAtEpochMs
    });
    return entry === null ? null : computeAppOutboxInsert(entry);
}

function computeCompletion<Result>(
    facts: AppInboxCompletionFacts,
    durableResult: Result
): AppInboxCompletionComputed<Result> {
    return computeAppInboxCompletion({
        ...facts,
        durableResult,
        status: EntityStatus.COMPLETED
    });
}

function assertExactOperationComputed<Expected, Candidate>(
    expected: Expected,
    candidate: Candidate,
    path: string
): void {
    const projectionIssue = validateComputedProjection(expected, candidate, path)[0];
    if (projectionIssue !== undefined) {
        throw projectionIssue.cause;
    }
}

function toWsSessionGenerationGuardFacts(
    connection: ClientAuthorisedWsSessionConnectAppInboxPayload,
    lifecycleFacts: WsSessionGenerationFacts
): WsSessionGenerationGuardFacts {
    return {
        ...lifecycleFacts,
        expireAtEpochMs: resourceInboxRetryExpiryAtEpochMs(
            connection.generationStartedAtEpochMs,
            connection.expiresAtEpochMs
        )
    };
}

interface ComputeExpiredSessionSuccessorEntryInput {
    readonly context: AppInboxAttemptMetadata;
    readonly pageInput: ClientExpiredSessionPageInput;
    readonly nextAfterKey: string | null;
    readonly createdAtEpochMs: number;
}

function computeExpiredSessionSuccessorEntry(
    input: ComputeExpiredSessionSuccessorEntryInput
): ResourceEntry | null {
    const { context, pageInput, nextAfterKey, createdAtEpochMs } = input;
    if (nextAfterKey === null) {
        return null;
    }
    const key = toAppQueueKey({
        topicId: context.entry.key.topicId,
        resourceId: `expire-client-sessions:${pageInput.atEpochMs}:${nextAfterKey}`,
        contextId: context.entry.key.contextId
    });
    const enqueue = {
        ...context.enqueue,
        topicId: key.topicId,
        resourceId: key.resourceId,
        contextId: key.contextId,
        data: encodeAppInboxCommand(
            { atEpochMs: pageInput.atEpochMs, afterKey: nextAfterKey },
            'Expired client sessions AppInbox continuation'
        )
    };
    const message: ALMessage = {
        id: {
            v: AL_MESSAGE_ENVELOPE_VERSION,
            msgId: key.resourceId,
            ts: createdAtEpochMs,
            senderId: context.message.id.senderId,
            traceId: context.message.id.traceId
        },
        route: key,
        payload: {
            typeId: enqueue.type,
            contentType: 'application/json',
            resource: JSON.stringify(enqueue)
        },
        audit: {
            createdBy: context.message.id.senderId,
            createdTs: createdAtEpochMs
        }
    };
    const createdAt = Temporal.Instant.fromEpochMilliseconds(createdAtEpochMs)
        .toZonedDateTimeISO('UTC')
        .toPlainDateTime();
    return {
        key,
        resource: JSON.stringify(message),
        typeId: EnqueuedType.APP_INBOX,
        status: EntityStatus.NEW,
        audit: {
            date: createdAt.toPlainTime(),
            createdBy: context.entry.audit.createdBy,
            createdTs: createdAt,
            expiryTs: context.entry.audit.expiryTs
        },
        dequeueAudit: { attempts: 0 }
    };
}
