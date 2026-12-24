import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessageRow } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { resolveALMessageExpireAtMs } from '@shared/al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import type { ALOutboundCapturedPolicy } from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';
import {
    decodeALOutboundCanonicalMessage,
    decodeALOutboundIdentityEntry,
    toALOutboundIdentityKey
} from '@shared/alm/outbound/al-outbound-canonical-message.ts';
import { readALOutboundReferenceExpiredInStore } from '@shared/alm/outbound/al-outbound-canonical-storage.ts';
import type { ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toALOutboundReceiptFacts } from '@shared/alm/outbound/lane/al-outbound-receipt-observation.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import { isKeysEqual, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import {
    DEFAULT_RESOURCE_INBOX_RETRY_POLICY,
    type ResourceInboxRetryPolicy
} from '@shared/queuebox/ResourceInboxRetryPolicy.ts';
import { createDefaultBackgroundTimers, type Timers } from '@shared/resilience/timers.ts';
import { validateWsQueueBoxServerRecipientAuthority } from '@shared/services/ws-queue-box-server/scope/requires-ws-queue-box-server-recipient-scope.ts';
import {
    toWsQueueBoxServerCapturedSendInput,
    toWsQueueBoxServerHeldSessionPolicy
} from '@shared/services/ws-queue-box-server/scope/to-ws-queue-box-server-captured-send-input.ts';
import type { WsQueueBoxServerClusterPublication } from '@shared/services/ws-queue-box-server/ws-queue-box-server-cluster-publication.ts';
import type {
    WsCapturedRecipientEligibilityFilters,
    WsServerLiveSendResult
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import {
    recordWsQueueBoxServerReceiptObservation,
    type WsQueueBoxServerReceiptObserver
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-observation.ts';
import { isWsQueueBoxServerReceiptRow } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-row.ts';
import type { ExpectedConnectionHolds } from '@shared/websocket/expected-connection-holds.ts';
import { HeldSendChain } from '@shared/websocket/held-send-chain.ts';
import {
    recordRallarTiming,
    timeRallarAsync,
    type RallarTimingDetails,
    type RallarTimingSink
} from '../observability/timing.ts';
import type { JsonWireValue } from '../protocol/json-wire-identity.ts';
import {
    decodeQueueBoxPubSubMessage,
    toPubSubMessage,
    type QueueBoxPubSubBridge,
    type QueueBoxPubSubMessage,
    type QueueBoxPubSubMessageKey
} from './queue-box-pub-sub-contracts.ts';
import { readCapturedSendEligibility, toCapturedSendDrops } from './read-captured-send-eligibility.ts';
import { requeueRemoteWsOutboxDeliveryFailure } from './requeue-remote-ws-outbox-delivery-failure.ts';
import type { RoomSendReceivers } from './room-send-receivers.ts';

/** The WS service the subscription delivers the other instances' rows through, beyond what a publication reaches. */
export interface QueueBoxPubSubWsService extends WsQueueBoxServerClusterPublication.LocalDelivery {
    readonly outbox: QueueBoxResourceEntryRepository;
    /** Sends a row's ordering report live to its origin, when that origin's socket is on this instance. */
    sendOrderingReport(
        message: ALMessage,
        audiencePeerIds: readonly string[] | undefined,
        judgedDrops: readonly string[] | undefined
    ): void;
}

export interface CreateQueueBoxPubSubOutboxPublisherOptions {
    readonly bridge: QueueBoxPubSubBridge;
    readonly channel: string;
    readonly publisherId: string;
    readonly timing?: RallarTimingSink;
    readonly receiptObserver?: WsQueueBoxServerReceiptObserver;
    /**
     * Re-checks a row's captured sessions before each local send: every scoped row's, and a frozen-audience row's (D498).
     * A send its dequeue judged narrows by `socket`; any other send by `local`.
     */
    readonly capturedRecipientEligibilityFilters?: Pick<WsCapturedRecipientEligibilityFilters, 'local' | 'socket'>;
    /** Bounds each re-check's read; background timers by default. */
    readonly timers?: Timers;
    /** Absent, a room row reaches only the sessions this process's room list names. */
    readonly roomSendReceivers?: RoomSendReceivers;
}

/**
 * This instance's publishing end of the bridge, built before the WS service that publishes through it. The
 * subscription `installQueueBoxPubSubBridge` starts shares its bridge, channel and held sends.
 */
export interface QueueBoxPubSubOutboxPublisher {
    readonly bridge: QueueBoxPubSubBridge;
    readonly channel: string;
    readonly publisherId: string;
    readonly timing: RallarTimingSink | undefined;
    readonly receiptObserver: WsQueueBoxServerReceiptObserver | undefined;
    readonly capturedRecipientEligibilityFilters:
        CreateQueueBoxPubSubOutboxPublisherOptions['capturedRecipientEligibilityFilters'];
    readonly timers: Timers;
    readonly roomSendReceivers: RoomSendReceivers | undefined;
    /**
     * One session's held sends, run one after the other so they reach it in the order they were held, whether this
     * instance published the row or another did.
     */
    readonly heldSends: HeldSendChain;
    readonly publish: WsQueueBoxServerClusterPublication.Publisher;
    /** False once `stopReceiving` ran: the subscription then drops a notice before it loads the notice's row. */
    readonly isReceiving: () => boolean;
    readonly stopReceiving: () => void;
}

export interface InstallQueueBoxPubSubBridgeOptions {
    readonly publisher: QueueBoxPubSubOutboxPublisher;
    readonly wsQBoxServerService: QueueBoxPubSubWsService;
    readonly onSubscribed?: () => void;
    readonly clock?: ALOutboundMessageRuntime.Clock;
    readonly retryPolicy?: ResourceInboxRetryPolicy;
    readonly jitterUnit?: () => number;
    readonly onValidatedOutboxKeyReceived?: (entry: ResourceEntry) => void;
    /**
     * Announces a requeued row to the engine that owns the outbox. A requeue writes outside every ALM
     * runtime, so absence leaves the row waiting out the owner's idle ceiling.
     */
    readonly wakeQueueEngine?: () => void;
}

/** A publication's options: the publisher's, with the service that passed itself as this publication's local delivery. */
interface QueueBoxOutboxPublicationOptions
    extends Omit<QueueBoxPubSubOutboxPublisher, 'publish' | 'isReceiving' | 'stopReceiving'> {
    readonly wsQBoxServerService: WsQueueBoxServerClusterPublication.LocalDelivery;
}

interface ReceiveQueueBoxPubSubMessageDependencies {
    readonly isReceiving: QueueBoxPubSubOutboxPublisher['isReceiving'];
    readonly clock: ALOutboundMessageRuntime.Clock;
    readonly wsQBoxServerService: QueueBoxPubSubWsService;
    readonly channel: string;
    readonly publisherId: string;
    /** Absent, the subscription's stages are not timed. */
    readonly timing: RallarTimingSink | undefined;
    readonly retryPolicy: ResourceInboxRetryPolicy;
    readonly jitterUnit: () => number;
    /** Absent, no one is told which outbox keys a received notice validated. */
    readonly onValidatedOutboxKeyReceived: ((entry: ResourceEntry) => void) | undefined;
    /** Absent, a requeued row waits out the owner's idle ceiling. */
    readonly wakeQueueEngine: (() => void) | undefined;
    readonly capturedRecipientEligibilityFilters:
        CreateQueueBoxPubSubOutboxPublisherOptions['capturedRecipientEligibilityFilters'];
    readonly timers: Timers;
    readonly roomSendReceivers: RoomSendReceivers | undefined;
    /** One session's held sends, run one after the other so they reach it in the order they were held. */
    readonly heldSends: HeldSendChain;
}

interface SendRemoteQueueBoxOutboxEntryDependencies {
    readonly wsQBoxServerService: QueueBoxPubSubWsService;
    readonly publisherId: string;
    /** Absent, the remote send's stages are not timed. */
    readonly timing: RallarTimingSink | undefined;
    readonly retryPolicy: ResourceInboxRetryPolicy;
    readonly jitterUnit: () => number;
    /** Absent, a requeued row waits out the owner's idle ceiling. */
    readonly wakeQueueEngine: (() => void) | undefined;
    readonly capturedRecipientEligibilityFilters:
        CreateQueueBoxPubSubOutboxPublisherOptions['capturedRecipientEligibilityFilters'];
    readonly timers: Timers;
    readonly roomSendReceivers: RoomSendReceivers | undefined;
    /** One session's held sends, run one after the other so they reach it in the order they were held. */
    readonly heldSends: HeldSendChain;
}

interface RequeueFailedRemoteOutboxEntryInput {
    readonly message: QueueBoxPubSubMessage;
    readonly entry: ResourceEntry;
    readonly options: SendRemoteQueueBoxOutboxEntryDependencies;
    readonly result: Pick<WsServerLiveSendResult, 'recipientCount' | 'failedCount'>;
}

interface SendToCapturedLocalTargetsInput {
    readonly message: ALMessage;
    readonly entry: ResourceEntry;
    readonly policy: ALOutboundCapturedPolicy | undefined;
    readonly sentPositions: Readonly<Record<string, number>> | null;
    /** The captured sessions this attempt's dequeue dropped; undefined when no dequeue judged this send. */
    readonly judgedDrops: readonly string[] | undefined;
}

interface ObserveCapturedLocalSendInput extends SendToCapturedLocalTargetsInput {
    readonly result: WsServerLiveSendResult;
    readonly envelope: QueueBoxPubSubMessage;
}

/** A receipt row sends with no captured policy of its own; a row whose admission expired with its message, nothing. */
type CapturedPublicationPolicy =
    | { readonly kind: 'sendable'; readonly policy: ALOutboundCapturedPolicy | undefined; }
    | { readonly kind: 'expired'; };

interface ResolveResourceEntryFromPubSubMessageDependencies {
    readonly clock: ALOutboundMessageRuntime.Clock;
    readonly loadByKey: (
        key: QueueBoxPubSubMessageKey
    ) => Promise<ResourceEntry | undefined>;
    /** Whether the store's own clock has reached the deadline: the message's rows then expire with it there. */
    readonly readDeadlineReachedInStore: (expiresAtMs: number) => Promise<boolean>;
    /** Absent, the resolution's stages are not timed. */
    readonly timing: RallarTimingSink | undefined;
}

export function createQueueBoxPubSubOutboxPublisher(
    options: CreateQueueBoxPubSubOutboxPublisherOptions
): QueueBoxPubSubOutboxPublisher {
    let receiving = true;
    const publisher = {
        bridge: options.bridge,
        channel: options.channel,
        publisherId: options.publisherId,
        timing: options.timing,
        receiptObserver: options.receiptObserver,
        capturedRecipientEligibilityFilters: options.capturedRecipientEligibilityFilters,
        timers: options.timers ?? createDefaultBackgroundTimers(),
        roomSendReceivers: options.roomSendReceivers,
        heldSends: new HeldSendChain()
    };
    return {
        ...publisher,
        publish: (publication, localDelivery) =>
            writeQueueBoxOutboxPublication(publication, { ...publisher, wsQBoxServerService: localDelivery }),
        isReceiving: () => receiving,
        stopReceiving: () => {
            receiving = false;
        }
    };
}

export function installQueueBoxPubSubBridge(options: InstallQueueBoxPubSubBridgeOptions): Promise<void> {
    const {
        publisher,
        wsQBoxServerService,
        retryPolicy = DEFAULT_RESOURCE_INBOX_RETRY_POLICY,
        jitterUnit = Math.random,
        clock = { nowMs: Date.now }
    } = options;
    const { bridge, channel, publisherId, timing } = publisher;
    const readiness = timeRallarAsync(
        timing,
        { component: 'queuebox-pubsub', operation: 'listener-subscribe', details: { channel } },
        async () => {
            await bridge.subscribe(channel, async (message) => {
                await receiveQueueBoxPubSubMessage(message, {
                    isReceiving: publisher.isReceiving,
                    clock,
                    wsQBoxServerService,
                    channel,
                    publisherId,
                    timing,
                    retryPolicy,
                    jitterUnit,
                    onValidatedOutboxKeyReceived: options.onValidatedOutboxKeyReceived,
                    wakeQueueEngine: options.wakeQueueEngine,
                    capturedRecipientEligibilityFilters: publisher.capturedRecipientEligibilityFilters,
                    timers: publisher.timers,
                    roomSendReceivers: publisher.roomSendReceivers,
                    heldSends: publisher.heldSends
                });
            }, options.onSubscribed);
        }
    );
    void readiness.catch((error) => {
        console.error('QueueBox pub/sub bridge listener failed:', error);
    });

    return readiness;
}

async function writeQueueBoxOutboxPublication(
    publication: WsQueueBoxServerClusterPublication.Publication,
    options: QueueBoxOutboxPublicationOptions
): Promise<void> {
    const { message, entry, deferObservation, judgedDrops } = publication;
    const facts = options.receiptObserver === undefined ? undefined : toALOutboundReceiptFacts(message);
    const serverPeerId = message.id.senderId;
    let publishCall: 'not-called' | 'invoked' | 'returned' = 'not-called';
    let directCall: 'not-called' | 'invoked' | 'returned' = 'not-called';
    let result: WsServerLiveSendResult | undefined;
    let outcome: 'returned' | 'threw' = 'threw';
    try {
        const envelope = toPubSubMessage({
            channel: options.channel,
            publisherId: options.publisherId,
            entry,
            droppedSessionIds: judgedDrops
        });
        publishCall = 'invoked';
        await publishOutboxClusterNotice(envelope, options);
        publishCall = 'returned';
        const captured = options.timing === undefined
            ? await readCapturedPublicationPolicy(options.wsQBoxServerService, publication)
            : await readLocalPublicationPolicy(publication, envelope, options);
        if (captured.kind === 'expired') {
            outcome = 'returned';
            return;
        }
        const sentPositions = await options.wsQBoxServerService.readSentPositions(message);
        directCall = 'invoked';
        const local = { message, entry, policy: captured.policy, sentPositions, judgedDrops };
        result = await sendToCapturedLocalTargets(local, options);
        directCall = 'returned';
        observeCapturedLocalSend({ ...local, result, envelope }, options);
        if (result.failedCount > 0) {
            throw new Error(`Failed ${result.failedCount} local WS outbox sends`);
        }
        outcome = 'returned';
    }
    finally {
        if (facts !== undefined) {
            recordWsQueueBoxServerReceiptObservation(options.receiptObserver, {
                ...facts,
                kind: 'receipt-publication',
                serverPeerId,
                publisherId: options.publisherId,
                publishCall,
                directCall,
                outcome,
                directStatus: result?.status,
                recipientCount: result?.recipientCount,
                sentCount: result?.sentCount,
                failedCount: result?.failedCount
            }, deferObservation);
        }
    }
}

/** One endpoint separates the captured-policy read from synchronous send and deferred-audience bookkeeping. */
async function readLocalPublicationPolicy(
    publication: WsQueueBoxServerClusterPublication.Publication,
    envelope: QueueBoxPubSubMessage,
    options: QueueBoxOutboxPublicationOptions
): Promise<CapturedPublicationPolicy> {
    let status: 'ok' | 'error' = 'error';
    try {
        const captured = await readCapturedPublicationPolicy(options.wsQBoxServerService, publication);
        status = 'ok';
        return captured;
    }
    finally {
        if (options.timing !== undefined) {
            recordPubSubTiming({
                timing: options.timing,
                operation: 'outbox-captured-policy-read',
                message: envelope,
                details: { capturedPolicy: publication.committedPolicy === undefined ? 'stored' : 'committed' },
                status
            });
        }
    }
}

/** Holds awaited local recipients and records the completed direct-send boundary. */
function observeCapturedLocalSend(
    input: ObserveCapturedLocalSendInput,
    options: QueueBoxOutboxPublicationOptions
): void {
    const { result, envelope, ...local } = input;
    const awaited = deferAwaitedCapturedRecipients(local, result, options);
    recordPubSubTiming({
        timing: options.timing,
        operation: 'outbox-direct-send',
        message: envelope,
        details: {
            localPublisherId: options.publisherId,
            deliveryStatus: result.status,
            recipientCount: result.recipientCount,
            sentCount: result.sentCount,
            failedCount: result.failedCount,
            deferredCount: awaited.heldCount,
            deferEvictedCount: awaited.evictedCount
        }
    });
}

/** The actual cluster publish call and its existing return endpoint share one side-effect boundary. */
async function publishOutboxClusterNotice(
    envelope: QueueBoxPubSubMessage,
    options: QueueBoxOutboxPublicationOptions
): Promise<void> {
    if (options.timing !== undefined) {
        recordPubSubTiming({ timing: options.timing, operation: 'outbox-cluster-publish-start', message: envelope });
    }
    try {
        await options.bridge.publish(options.channel, envelope);
    }
    catch (error) {
        if (options.timing !== undefined) {
            recordPubSubTiming({
                timing: options.timing,
                operation: 'outbox-cluster-publish-error',
                message: envelope,
                status: 'error'
            });
        }
        throw error;
    }
    recordPubSubTiming({ timing: options.timing, operation: 'outbox-cluster-publish', message: envelope });
}

async function receiveQueueBoxPubSubMessage(
    wireValue: JsonWireValue,
    options: ReceiveQueueBoxPubSubMessageDependencies
): Promise<void> {
    const message = decodeQueueBoxPubSubMessage(wireValue, options.channel);
    if (!message) {
        recordPubSubTiming({
            timing: options.timing,
            operation: 'drop-malformed',
            message: undefined
        });
        return;
    }
    if (message.publisherId === options.publisherId || !options.isReceiving()) {
        return;
    }
    recordRallarTiming({
        sink: options.timing,
        event: {
            component: 'queuebox-pubsub',
            operation: 'cluster-receive',
            details: {
                channel: options.channel,
                delivery: message.delivery,
                entryKind: 'ws-outbox'
            }
        },
        status: 'ok',
        durationMs: 0
    });
    const entry = await resolveResourceEntryFromPubSubMessage(message, {
        clock: options.clock,
        loadByKey: async (key) => await options.wsQBoxServerService.outbox.getItem(key),
        readDeadlineReachedInStore: async (expiresAtMs) =>
            await readALOutboundReferenceExpiredInStore(options.wsQBoxServerService.outbox, { expiresAtMs }),
        timing: options.timing
    });
    if (!entry) {
        return;
    }
    notifyValidatedOutboxKey(entry, options.onValidatedOutboxKeyReceived);
    await sendRemoteQueueBoxOutboxEntry(message, entry, {
        wsQBoxServerService: options.wsQBoxServerService,
        publisherId: options.publisherId,
        timing: options.timing,
        retryPolicy: options.retryPolicy,
        jitterUnit: options.jitterUnit,
        wakeQueueEngine: options.wakeQueueEngine,
        capturedRecipientEligibilityFilters: options.capturedRecipientEligibilityFilters,
        timers: options.timers,
        roomSendReceivers: options.roomSendReceivers,
        heldSends: options.heldSends
    });
}

function notifyValidatedOutboxKey(
    entry: ResourceEntry,
    callback: ((entry: ResourceEntry) => void) | undefined
): void {
    try {
        callback?.(entry);
    }
    catch (error) {
        console.error('QueueBox validated outbox-key callback failed:', error);
    }
}

async function sendRemoteQueueBoxOutboxEntry(
    message: QueueBoxPubSubMessage,
    entry: ResourceEntry,
    options: SendRemoteQueueBoxOutboxEntryDependencies
): Promise<void> {
    const remoteMessage = decodePersistedALMessageRow(entry);
    let result: WsServerLiveSendResult;
    let awaited: ExpectedConnectionHolds.AudienceHold;
    try {
        const captured = await readCapturedPublicationPolicy(
            options.wsQBoxServerService,
            { message: remoteMessage, entry, committedPolicy: undefined }
        );
        if (captured.kind === 'expired') {
            return;
        }
        const local = {
            message: remoteMessage,
            entry,
            policy: captured.policy,
            sentPositions: await options.wsQBoxServerService.readSentPositions(remoteMessage),
            judgedDrops: message.droppedSessionIds
        };
        result = await sendToCapturedLocalTargets(local, options);
        awaited = deferAwaitedCapturedRecipients(local, result, options);
        // The dequeuing instance rarely holds the origin's socket, so every instance offers the row's report.
        options.wsQBoxServerService.sendOrderingReport(
            remoteMessage,
            captured.policy?.admittedAudience,
            message.droppedSessionIds
        );
    }
    catch (error) {
        if (error instanceof ALAdmissionCorruptionError) {
            throw error;
        }
        await requeueFailedRemoteOutboxEntry({
            message,
            entry,
            options,
            result: { recipientCount: 0, failedCount: 1 }
        });
        return;
    }
    recordPubSubTiming({
        timing: options.timing,
        operation: 'outbox-direct-send',
        message,
        details: {
            localPublisherId: options.publisherId,
            deliveryStatus: result.status,
            recipientCount: result.recipientCount,
            sentCount: result.sentCount,
            failedCount: result.failedCount,
            deferredCount: awaited.heldCount,
            deferEvictedCount: awaited.evictedCount
        }
    });
    if (result.failedCount === 0) {
        return;
    }

    await requeueFailedRemoteOutboxEntry({ message, entry, options, result });
}

async function requeueFailedRemoteOutboxEntry(
    input: RequeueFailedRemoteOutboxEntryInput
): Promise<void> {
    const { message, entry, options, result } = input;
    const requeued = await requeueRemoteWsOutboxDeliveryFailure(
        options.wsQBoxServerService.outbox,
        entry,
        {
            retryPolicy: options.retryPolicy,
            jitterUnit: options.jitterUnit
        }
    );
    recordPubSubTiming({
        timing: options.timing,
        operation: 'outbox-remote-send-failed',
        message,
        details: {
            localPublisherId: options.publisherId,
            recipientCount: result.recipientCount,
            failedCount: result.failedCount,
            durableStatus: requeued?.status ?? 'stale',
            reservationAttempt: entry.dequeueAudit.attempts
        }
    });
    if (requeued !== undefined) {
        options.wakeQueueEngine?.();
    }
}

/** A receipt row answers its origin and carries no captured policy of its own. */
async function readCapturedPublicationPolicy(
    service: WsQueueBoxServerClusterPublication.LocalDelivery,
    row: Pick<WsQueueBoxServerClusterPublication.Publication, 'message' | 'entry' | 'committedPolicy'>
): Promise<CapturedPublicationPolicy> {
    if (isWsQueueBoxServerReceiptRow(row.message)) {
        return { kind: 'sendable', policy: undefined };
    }
    const policy = await service.readCapturedPolicy(row.message, row.entry, row.committedPolicy);
    return policy === undefined ? { kind: 'expired' } : { kind: 'sendable', policy };
}

/** A row with failed sends is retried, and its redelivery reaches the awaited session; only a settled row is held. */
function deferAwaitedCapturedRecipients(
    input: SendToCapturedLocalTargetsInput,
    result: Pick<WsServerLiveSendResult, 'failedCount' | 'supersededPeerIds'>,
    options: Pick<
        QueueBoxOutboxPublicationOptions,
        'wsQBoxServerService' | 'capturedRecipientEligibilityFilters' | 'timers' | 'roomSendReceivers' | 'heldSends'
    >
): ExpectedConnectionHolds.AudienceHold {
    const { policy } = input;
    if (result.failedCount > 0 || policy === undefined) {
        return { heldCount: 0, evictedCount: 0 };
    }
    return options.heldSends.holdForAudience(
        options.wsQBoxServerService.socket.expectedConnections,
        policy.admittedAudience ?? [],
        {
            expiresAtEpochMs: input.entry.audit.expiryTs.epochMilliseconds,
            refusedIds: result.supersededPeerIds,
            isRefused: (sessionId) => options.wsQBoxServerService.resolveSupersededPeerIds(policy).includes(sessionId),
            send: async (sessionId) => {
                await sendToCapturedLocalTargets(
                    {
                        ...input,
                        policy: toWsQueueBoxServerHeldSessionPolicy(policy, sessionId),
                        judgedDrops: undefined
                    },
                    options
                );
            }
        }
    );
}

async function sendToCapturedLocalTargets(
    input: SendToCapturedLocalTargetsInput,
    options: Pick<
        QueueBoxOutboxPublicationOptions,
        'wsQBoxServerService' | 'capturedRecipientEligibilityFilters' | 'timers' | 'roomSendReceivers'
    >
): Promise<WsServerLiveSendResult> {
    const { message, entry, policy } = input;
    if (
        (policy?.principalTargetId !== undefined || policy?.accountView !== undefined) &&
        validateWsQueueBoxServerRecipientAuthority(message, policy, entry.key).length > 0
    ) {
        throw new ALAdmissionCorruptionError(
            JSON.stringify(entry.key),
            new TypeError('Captured WS recipient authority differs from the publication target')
        );
    }
    const eligibility = await readCapturedSendEligibility({
        message,
        key: entry.key,
        policy,
        frozen: options.wsQBoxServerService.requiresFrozenAudience(message),
        judgedDrops: input.judgedDrops
    }, options);
    const eligibleSessionIds = eligibility.eligibleSessionIds ??
        await options.roomSendReceivers?.readReceivers(message, policy?.admittedAudience);
    const result = options.wsQBoxServerService.sendToTargetsWithResult(toWsQueueBoxServerCapturedSendInput({
        message,
        key: entry.key,
        policy,
        eligibleSessionIds,
        sentPositions: input.sentPositions
    }));
    await options.wsQBoxServerService.writeOutsideAudience(
        message,
        [...result.belowPositionPeerIds, ...toCapturedSendDrops(policy, eligibility)],
        'open-here'
    );
    return result;
}

async function resolveResourceEntryFromPubSubMessage(
    message: QueueBoxPubSubMessage,
    options: ResolveResourceEntryFromPubSubMessageDependencies
): Promise<ResourceEntry | undefined> {
    if (message.expiresAtMs <= options.clock.nowMs()) {
        return undefined;
    }
    const entry = await options.loadByKey(message.key);
    if (message.expiresAtMs <= options.clock.nowMs()) {
        return undefined;
    }
    if (!entry) {
        if (await options.readDeadlineReachedInStore(message.expiresAtMs)) {
            return undefined;
        }
        recordPubSubTiming({
            timing: options.timing,
            operation: 'key-load-miss',
            message
        });
        throw new ALAdmissionCorruptionError(
            JSON.stringify(message.key),
            new TypeError('Live cluster canonical message is missing')
        );
    }
    const canonical = decodePersistedALMessageRow(entry);
    if (
        !isKeysEqual(entry.key, message.key) || entry.typeId !== message.typeId ||
        resolveALMessageExpireAtMs(canonical) !== message.expiresAtMs ||
        entry.audit.expiryTs.epochMilliseconds < message.expiresAtMs
    ) {
        recordPubSubTiming({
            timing: options.timing,
            operation: 'key-load-mismatch',
            message
        });
        throw new ALAdmissionCorruptionError(
            JSON.stringify(message.key),
            new TypeError('Cluster notification differs from canonical message')
        );
    }
    if (message.expiresAtMs <= options.clock.nowMs()) {
        return undefined;
    }
    if (!await readLiveCanonicalIdentityForNotice(entry, message, options)) {
        return undefined;
    }
    recordPubSubTiming({
        timing: options.timing,
        operation: 'outbox-key-loaded',
        message
    });

    return entry;
}

async function readLiveCanonicalIdentityForNotice(
    entry: ResourceEntry,
    message: QueueBoxPubSubMessage,
    options: ResolveResourceEntryFromPubSubMessageDependencies
): Promise<boolean> {
    const identityEntry = await options.loadByKey(toALOutboundIdentityKey(entry.key));
    if (message.expiresAtMs <= options.clock.nowMs()) {
        return false;
    }
    if (!identityEntry) {
        if (await options.readDeadlineReachedInStore(message.expiresAtMs)) {
            return false;
        }
        throw new ALAdmissionCorruptionError(
            JSON.stringify(entry.key),
            new TypeError('Live cluster canonical identity is missing')
        );
    }
    const reference = decodeALOutboundIdentityEntry(identityEntry).reference;
    decodeALOutboundCanonicalMessage(reference, entry, identityEntry);
    if (
        !isKeysEqual(reference.key, message.key) || reference.typeId !== message.typeId ||
        reference.expiresAtMs !== message.expiresAtMs
    ) {
        throw new ALAdmissionCorruptionError(
            JSON.stringify(entry.key),
            new TypeError('Cluster notification differs from retained identity')
        );
    }
    return true;
}

interface RecordPubSubTimingInput {
    readonly timing: RallarTimingSink | undefined;
    readonly operation:
        | 'outbox-cluster-publish-start'
        | 'outbox-cluster-publish-error'
        | 'outbox-cluster-publish'
        | 'outbox-captured-policy-read'
        | 'outbox-direct-send'
        | 'drop-malformed'
        | 'outbox-remote-send-failed'
        | 'key-load-miss'
        | 'key-load-mismatch'
        | 'outbox-key-loaded';
    readonly message: Partial<QueueBoxPubSubMessage> | undefined;
    readonly details?: RallarTimingDetails;
    readonly status?: 'ok' | 'error';
}

function recordPubSubTiming(input: RecordPubSubTimingInput): void {
    const { timing, operation, message, details = {}, status = 'ok' } = input;
    recordRallarTiming({
        sink: timing,
        event: {
            component: 'queuebox-pubsub',
            operation,
            serviceId: message?.publisherId,
            details: { ...toPubSubTimingDetails(message), ...details }
        },
        status,
        durationMs: 0
    });
}

function toPubSubTimingDetails(
    message: Partial<QueueBoxPubSubMessage> | undefined
): RallarTimingDetails {
    return {
        channel: message?.channel,
        delivery: message?.delivery,
        topicId: message?.key?.topicId,
        resourceId: message?.key?.resourceId,
        contextId: message?.key?.contextId,
        typeId: message?.typeId
    };
}
