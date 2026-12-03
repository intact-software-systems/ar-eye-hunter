import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { isALIdentityConflictNack } from '../../alm/delivery/al-control-identity-conflict.ts';
import type { ALInboundParkLosses } from '../../alm/inbound/lane/al-inbound-park-losses.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundMessageRuntime
} from '../../alm/outbound/al-outbound-message-runtime.ts';
import { computeALOutboundDefaultExpiresAtMs } from '../../alm/outbound/to-al-outbound-message.ts';
import type { WsQueueBoxServerClusterPublication } from './ws-queue-box-server-cluster-publication.ts';
import type { WsQueueBoxServerLiveDelivery } from './ws-queue-box-server-live-delivery.ts';
import type { WsQueueBoxServerPreparedMessage } from './ws-queue-box-server-outbound-planning.ts';

export namespace WsQueueBoxServerControlDelivery {
    export interface Dependencies {
        readonly liveDelivery: Pick<WsQueueBoxServerLiveDelivery, 'sendToResolvedPeer'>;
        readonly clusterPublication: Pick<WsQueueBoxServerClusterPublication, 'hasPublisher'>;
        readonly outbound: Pick<ALOutboundMessageRuntime<WsQueueBoxServerPreparedMessage>, 'enqueueIfAbsent'>;
        readonly inboundLosses: Pick<ALInboundParkLosses, 'recordDroppedIdentityConflictNack'>;
    }
}

/**
 * Sends the controls this instance's inbound work produces. Any instance may claim that work, so a
 * control whose target has no socket here goes to the outbox, whose dequeue publishes it to every
 * instance once; without a cluster publisher no other instance exists and the control is dropped.
 * An `identity-conflict` NACK is the one exception: it goes live only and is dropped and counted
 * without a socket here, so it writes no row (ruled 2026-11-29).
 */
export class WsQueueBoxServerControlDelivery {
    readonly #dependencies: WsQueueBoxServerControlDelivery.Dependencies;

    constructor(dependencies: WsQueueBoxServerControlDelivery.Dependencies) {
        this.#dependencies = dependencies;
    }

    async sendControlMessages(messages: readonly ALMessage[]): Promise<void> {
        for (const message of messages) {
            await this.sendControlMessage(message);
        }
    }

    async sendControlMessage(message: ALMessage): Promise<void> {
        const toPeerId = message.targets?.mode === 'unicast' ? message.targets.toPeerId : undefined;
        if (!toPeerId) {
            console.warn(`Cannot send WS server control message without unicast target: ${message.payload.typeId}`);
            return;
        }
        if (this.#dependencies.liveDelivery.sendToResolvedPeer({ peerId: toPeerId, message }) > 0) {
            return;
        }
        if (isALIdentityConflictNack(message)) {
            this.#dependencies.inboundLosses.recordDroppedIdentityConflictNack();
            return;
        }
        if (!this.#dependencies.clusterPublication.hasPublisher()) {
            console.warn(`Cannot resolve WS server control target ${toPeerId} for ${message.payload.typeId}`);
            return;
        }
        await this.writeClusterOutboxRow(message, toPeerId);
    }

    private async writeClusterOutboxRow(message: ALMessage, toPeerId: string): Promise<void> {
        const handedOff = toWsQueueBoxServerHandedOffControl(message);
        const result = await this.#dependencies.outbound.enqueueIfAbsent(
            handedOff,
            toWsQueueBoxServerHandedOffControlPlan(handedOff)
        );
        console.log(
            `WS server control ${message.payload.typeId} ${message.id.msgId} has no socket for ${toPeerId} here; ` +
                `handed to the cluster outbox (${result.verdict.kind})`
        );
    }
}

/**
 * The expiry bounds a row whose cluster publication keeps failing; a delivered row completes on its first dequeue.
 * It counts from the control's creation, so a re-send carries the same expiry and meets its own row as a duplicate.
 */
function toWsQueueBoxServerHandedOffControl(message: ALMessage): ALMessage {
    return {
        ...message,
        constraints: {
            ...message.constraints,
            expiresAtMs: message.constraints?.expiresAtMs ?? computeALOutboundDefaultExpiresAtMs(message)
        }
    };
}

/** As a receipt's: a durable row whose immediate phase sends nothing, so its dequeue publishes it. */
function toWsQueueBoxServerHandedOffControlPlan(
    message: ALMessage
): ALOutboundDispatchPlan<WsQueueBoxServerPreparedMessage> {
    return {
        msg: message,
        dropReasonCode: undefined,
        lane: 'durable',
        preparedMessages: []
    };
}
