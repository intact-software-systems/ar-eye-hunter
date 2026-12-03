import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { isALControlTypeId } from '../../../al-contracts/al-control-type-ids.ts';
import type { ALMessageRejection } from '../../../al-contracts/al-message-persistence-validation.ts';
import type { ALInboundMessageRuntime } from '../../../alm/inbound/al-inbound-message-runtime.ts';
import type { Either } from '../../../resilience/Either.ts';
import type { ConnectionContext } from '../../../websocket/json-web-socket-server.ts';
import type {
    WsQueueBoxServerCapacityCounts,
    WsQueueBoxServerRefusalNackOutcome
} from '../capacity/ws-queue-box-server-capacity-counts.ts';
import type { WsQueueBoxServerConnectionCapacity } from '../capacity/ws-queue-box-server-connection-capacity.ts';
import type { WsQueueBoxServerLiveDelivery } from '../ws-queue-box-server-live-delivery.ts';
import type { WsQueueBoxServerTargetResolution } from '../ws-queue-box-server-target-resolution.ts';
import { toWsQueueBoxServerSenderNack } from './to-ws-queue-box-server-sender-nack.ts';

export namespace WsQueueBoxServerCapacityNack {
    export interface Dependencies {
        readonly serverPeerId: string;
        /** The clock the inbound admission reads, which dates the refusal. */
        readonly clock: ALInboundMessageRuntime.Clock;
        readonly newControlId: () => string;
        readonly liveDelivery: Pick<WsQueueBoxServerLiveDelivery, 'sendToResolvedPeer'>;
        readonly targetResolution: Pick<WsQueueBoxServerTargetResolution, 'resolvePeerIdForConnection'>;
        readonly connectionCapacity: Pick<WsQueueBoxServerConnectionCapacity, 'holdsRefusalNack' | 'spendRefusalNack'>;
        readonly counts: WsQueueBoxServerCapacityCounts;
    }

    /** A message from the peer id its connection proved, on that connection. */
    export interface SenderMessage {
        readonly message: ALMessage;
        readonly senderPeerId: string;
        readonly connection: ConnectionContext;
    }
}

/**
 * The one `overloaded` NACK a capacity refusal is answered with, to the refused sender only and at most as often as the
 * connection's refusal NACK budget allows. It writes to a socket this server holds and nowhere else: it holds no
 * outbound runtime, no control delivery and no store, so a sender with no open socket here is not answered.
 */
export class WsQueueBoxServerCapacityNack {
    readonly #dependencies: WsQueueBoxServerCapacityNack.Dependencies;

    constructor(dependencies: WsQueueBoxServerCapacityNack.Dependencies) {
        this.#dependencies = dependencies;
    }

    /** A message the sender gate refused: its sender is the connection's proven peer. */
    sendSenderMessageNack(refusal: WsQueueBoxServerCapacityNack.SenderMessage): void {
        this.#dependencies.counts.recordRefusalNack(
            this.sendNack(refusal.message, refusal.senderPeerId, refusal.connection)
        );
    }

    /**
     * A frame the connection gate refused, before anything proved who sent it: answered only when it decoded to a data
     * message whose claimed sender is the peer the connection resolves to. A control or an undecodable frame names no
     * data message to NACK.
     */
    sendFrameRefusalNack(connection: ConnectionContext, decoded: Either<ALMessageRejection, ALMessage>): void {
        const message = decoded.right;
        const senderPeerId = message === undefined || isALControlTypeId(message.payload.typeId)
            ? undefined
            : this.#dependencies.targetResolution.resolvePeerIdForConnection(connection.id, message);
        this.#dependencies.counts.recordRefusalNack(
            message === undefined || senderPeerId === undefined || senderPeerId !== message.id.senderId
                ? 'unaddressed'
                : this.sendNack(message, senderPeerId, connection)
        );
    }

    /**
     * A token of the connection's budget is spent only for a NACK written: one the control limits refuse to build, or
     * one no socket of the sender's here takes, spends nothing. A closed connection's budget is not opened again: its
     * state left with it, and its NACK has no socket here. Every socket of the sender's here gets the NACK, under the
     * budget of the connection the refused message came in.
     */
    private sendNack(
        message: ALMessage,
        senderPeerId: string,
        connection: ConnectionContext
    ): WsQueueBoxServerRefusalNackOutcome {
        const { clock, connectionCapacity, liveDelivery } = this.#dependencies;
        if (!connection.isOpen) {
            return 'unaddressed';
        }
        const nowEpochMs = clock.nowMs();
        const nack = toWsQueueBoxServerSenderNack({
            serverPeerId: this.#dependencies.serverPeerId,
            message,
            reason: 'overloaded',
            serverSnapshotVersion: undefined,
            observedAtEpochMs: nowEpochMs,
            controlMsgId: this.#dependencies.newControlId()
        });
        if (nack.right === undefined) {
            return 'unaddressed';
        }
        // A replaced connection keeps its id, so the budget is keyed on the generation, as the connection gate is.
        if (!connectionCapacity.holdsRefusalNack(connection.generationId, nowEpochMs)) {
            return 'withheld';
        }
        if (liveDelivery.sendToResolvedPeer({ peerId: senderPeerId, message: nack.right }) === 0) {
            return 'unaddressed';
        }
        connectionCapacity.spendRefusalNack(connection.generationId, nowEpochMs);
        return 'sent';
    }
}
