import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALOutboundCapturedPolicy } from '../../alm/outbound/admission/al-outbound-admission-validation.ts';
import { toALOutboundCanonicalKey } from '../../alm/outbound/al-outbound-canonical-message.ts';
import type {
    ALOutboundMessageRuntime,
    ALOutboundSettledSendResult
} from '../../alm/outbound/al-outbound-message-runtime.ts';
import { toALOutboundReceiptFacts } from '../../alm/outbound/lane/al-outbound-receipt-observation.ts';
import type { ALWorkObservationDeferral } from '../../alm/work/al-work-loop.ts';
import { EnqueuedType } from '../../api/api-config.ts';
import type { ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import type { JsonWebSocketServer } from '../../websocket/json-web-socket-server.ts';
import { QueueBoxUtilities } from '../queue-box-utilities.ts';
import type { WsServerLiveSendInputDto, WsServerLiveSendResult } from './ws-queue-box-server-contracts.ts';
import type { WsQueueBoxServerPreparedMessage } from './ws-queue-box-server-outbound-planning.ts';
import {
    recordWsQueueBoxServerReceiptObservation,
    type WsQueueBoxServerReceiptObserver
} from './ws-queue-box-server-receipt-observation.ts';
import {
    computeWsQueueBoxServerReceiptRepublishDelayMs,
    isWsQueueBoxServerReceiptRow
} from './ws-queue-box-server-receipt-row.ts';
import type { WsQueueBoxServerTargetResolution } from './ws-queue-box-server-target-resolution.ts';
import type { WsOutsideAudienceJudgement } from './ws-queue-box-server-track-order.ts';

export namespace WsQueueBoxServerClusterPublication {
    /** What a publishing row hands its publisher beside the row itself. */
    export interface Handoff {
        /** The captured policy the row's own commit wrote; absent, the publisher reads the stored one. */
        readonly committedPolicy: ALOutboundCapturedPolicy | undefined;
        readonly deferObservation: ALWorkObservationDeferral | undefined;
        /** The captured sessions this attempt's dequeue dropped; undefined when no dequeue judged the row. */
        readonly judgedDrops: readonly string[] | undefined;
    }

    /** One durable outbox row a publisher hands to every other instance and delivers to this instance's own targets. */
    export interface Publication extends Handoff {
        readonly message: ALMessage;
        readonly entry: ResourceEntry;
    }

    /**
     * What a publisher reaches this instance's own targets through. The service passes itself with each publication,
     * so a publisher is built before the service and needs none of it.
     */
    export interface LocalDelivery {
        readonly socket: Pick<JsonWebSocketServer, 'expectedConnections'>;
        /** The policy the row's own commit handed over is checked instead of read back; undefined once it expired. */
        readCapturedPolicy(
            message: ALMessage,
            entry: ResourceEntry,
            committedPolicy: ALOutboundCapturedPolicy | undefined
        ): Promise<ALOutboundCapturedPolicy | undefined>;
        sendToTargetsWithResult(input: WsServerLiveSendInputDto): WsServerLiveSendResult;
        /** The named sessions whose open socket here is older than the connection the policy names. */
        resolveSupersededPeerIds(policy: Pick<ALOutboundCapturedPolicy, 'admittedConnections'>): readonly string[];
        requiresFrozenAudience(message: ALMessage): boolean;
        /** The positions the row's first dequeue recorded, from which each local copy takes its entry. */
        readSentPositions(message: ALMessage): Promise<Readonly<Record<string, number>> | null>;
        /** Records each session a send reached nothing of outside the audience of the receipt its origin awaits. */
        writeOutsideAudience(
            message: ALMessage,
            sessionIds: readonly string[],
            judgement: WsOutsideAudienceJudgement
        ): Promise<void>;
    }

    /**
     * Hands one durable outbox row to every other instance and delivers it to this instance's own targets through
     * `localDelivery`, under the captured policy its commit handed over or, without one, the stored policy it reads once.
     */
    export type Publisher = (publication: Publication, localDelivery: LocalDelivery) => Promise<void>;

    export interface Dependencies {
        /** Absent on a single instance: no other instance exists, so nothing is published. */
        readonly publisher: Publisher | undefined;
        readonly creationNow: QueueBoxUtilities.CreationClock;
        readonly targetResolution: WsQueueBoxServerTargetResolution;
        /** The outbound owner's canonical scope, which locates the outbox row a publication names. */
        readonly canonicalScope: string;
        readonly clock: ALOutboundMessageRuntime.Clock;
        readonly receiptObserver: WsQueueBoxServerReceiptObserver | undefined;
        readonly serverPeerId: string;
    }

    export type ClusterPreparedMessage = Extract<
        WsQueueBoxServerPreparedMessage,
        { kind: 'cluster-local-complete' | 'cluster-receipt'; }
    >;
}

/**
 * The cluster publisher a composition constructs, and what the server publishes through it: every
 * dequeued outbox row once, except a receipt, which publishes itself from its own send attempts until
 * its origin has a session on this instance or the row expires at its deadline plus the receipt grace.
 */
export class WsQueueBoxServerClusterPublication {
    readonly #dependencies: WsQueueBoxServerClusterPublication.Dependencies;

    constructor(dependencies: WsQueueBoxServerClusterPublication.Dependencies) {
        this.#dependencies = dependencies;
    }

    hasPublisher(): boolean {
        return this.#dependencies.publisher !== undefined;
    }

    async writeDequeuedRow(
        publication: Omit<WsQueueBoxServerClusterPublication.Publication, 'deferObservation'>,
        localDelivery: WsQueueBoxServerClusterPublication.LocalDelivery
    ): Promise<void> {
        const publisher = this.#dependencies.publisher;
        if (publisher === undefined || isWsQueueBoxServerReceiptRow(publication.message)) {
            return;
        }
        await publisher({ ...publication, deferObservation: undefined }, localDelivery);
    }

    async writePreparedMessage(
        prepared: WsQueueBoxServerClusterPublication.ClusterPreparedMessage,
        lifecycle: ALOutboundMessageRuntime.SendLifecycle,
        localDelivery: WsQueueBoxServerClusterPublication.LocalDelivery
    ): Promise<ALOutboundSettledSendResult> {
        return prepared.kind === 'cluster-local-complete'
            ? { status: 'sent', submissionAttempted: true }
            : await this.writeReceiptRow(lifecycle, localDelivery);
    }

    /** The publisher also delivers to this instance, so a receipt whose origin is here now completes. */
    private async writeReceiptRow(
        lifecycle: ALOutboundMessageRuntime.SendLifecycle,
        localDelivery: WsQueueBoxServerClusterPublication.LocalDelivery
    ): Promise<ALOutboundSettledSendResult> {
        const message = lifecycle.canonicalMessage;
        const deferObservation = lifecycle.deferReceiptObservation;
        const facts = this.#dependencies.receiptObserver === undefined ? undefined : toALOutboundReceiptFacts(message);
        let publisherCall: 'absent' | 'invoked' | 'returned' = 'absent';
        let originIsHere: boolean | undefined;
        let result: ALOutboundSettledSendResult | undefined;
        try {
            originIsHere = this.#dependencies.targetResolution.resolveOutboundRecipients(message).length > 0;
            const publisher = this.#dependencies.publisher;
            if (publisher !== undefined) {
                const entry = {
                    ...QueueBoxUtilities.toResourceEntryFromMsg(
                        message,
                        EnqueuedType.WS_OUTBOX,
                        this.#dependencies.creationNow()
                    ),
                    key: toALOutboundCanonicalKey(this.#dependencies.canonicalScope, message)
                };
                publisherCall = 'invoked';
                await publisher({
                    message,
                    entry,
                    committedPolicy: undefined,
                    deferObservation,
                    judgedDrops: undefined
                }, localDelivery);
                publisherCall = 'returned';
            }
            result = originIsHere ? { status: 'sent', submissionAttempted: true } : {
                status: 'not-ready',
                submissionAttempted: false,
                retryAfterMs: computeWsQueueBoxServerReceiptRepublishDelayMs(message, this.#dependencies.clock.nowMs()),
                reason: 'WS receipt origin has no session on this instance'
            };
            return result;
        }
        finally {
            if (facts !== undefined) {
                recordWsQueueBoxServerReceiptObservation(this.#dependencies.receiptObserver, {
                    ...facts,
                    kind: 'receipt-transport',
                    serverPeerId: this.#dependencies.serverPeerId,
                    transport: 'cluster-receipt',
                    nativeCall: 'not-called',
                    connectionId: undefined,
                    publisherCall,
                    originIsHere,
                    outcome: result?.status ?? 'threw',
                    submissionAttempted: result?.submissionAttempted,
                    retryAfterMs: result?.retryAfterMs
                }, deferObservation);
            }
        }
    }
}
