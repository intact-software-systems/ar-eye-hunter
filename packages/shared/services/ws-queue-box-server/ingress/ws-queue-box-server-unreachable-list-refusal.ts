import { isALReceiptedListSend } from '../../../al-contracts/al-audience-narrowing.ts';
import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALMessageRejection } from '../../../al-contracts/al-message-persistence-validation.ts';
import type { ALInboundParkLosses } from '../../../alm/inbound/lane/al-inbound-park-losses.ts';
import type { ALOutboundMessageRuntime } from '../../../alm/outbound/al-outbound-message-runtime.ts';
import { toWsQueueBoxServerFrozenAudience } from '../receipt/to-ws-queue-box-server-receipt-opening.ts';
import type { WsServerInboundAuthorization } from '../ws-queue-box-server-contracts.ts';
import type { WsQueueBoxServerLiveDelivery } from '../ws-queue-box-server-live-delivery.ts';
import type { WsQueueBoxServerReceiptAggregation } from '../ws-queue-box-server-receipt-aggregation.ts';
import { toWsQueueBoxServerSenderNack } from './to-ws-queue-box-server-sender-nack.ts';

export namespace WsQueueBoxServerUnreachableListRefusal {
    export interface Dependencies {
        readonly serverPeerId: string;
        readonly clock: ALOutboundMessageRuntime.Clock;
        readonly newControlId: () => string;
        readonly liveDelivery: Pick<WsQueueBoxServerLiveDelivery, 'sendToResolvedPeer'>;
        readonly inboundLosses: Pick<ALInboundParkLosses, 'recordDroppedUnreachableListNack'>;
        /** Tells a send's origin that nobody was sent it, when its copy asked for an ordering report; never throws. */
        readonly reportSentToNobody: (message: ALMessage) => void;
        readonly readReceiptView: WsQueueBoxServerReceiptAggregation['readReceiptView'];
        readonly readIngressAdmission: WsQueueBoxServerReceiptAggregation.Dependencies['readIngressAdmission'];
    }

    export interface Input {
        readonly message: ALMessage;
        readonly roomAudience: Extract<WsServerInboundAuthorization, { authorized: true; }>['roomAudience'];
        /** The authorizer's own NACK policy, which its unicast refusal follows too. */
        readonly sendsNack: boolean;
    }
}

/**
 * Refuses a receipted list that names nobody in its room, before the server writes anything for it (D1433): admitted,
 * its receipt would expect nobody and read complete at once. Only a list judged so reads the stores, to keep one the
 * server admitted while its sessions were there. The NACK goes live only: with no socket of the sender here it is
 * dropped and counted. An ordered list handed over from RTC asks for an ordering report as well, which its origin's next
 * RTC send waits for and without which its recipients wait for the list's number.
 */
export class WsQueueBoxServerUnreachableListRefusal {
    readonly #dependencies: WsQueueBoxServerUnreachableListRefusal.Dependencies;

    constructor(dependencies: WsQueueBoxServerUnreachableListRefusal.Dependencies) {
        this.#dependencies = dependencies;
    }

    /** The rejection of a list that is refused, its NACK sent; undefined for every other message. */
    async refuse(
        { message, roomAudience, sendsNack }: WsQueueBoxServerUnreachableListRefusal.Input
    ): Promise<ALMessageRejection | undefined> {
        if (
            roomAudience === undefined || !isALReceiptedListSend(message) ||
            isStatedToServer(message, this.#dependencies.serverPeerId) ||
            toWsQueueBoxServerFrozenAudience(message, message.id.senderId, roomAudience.recipientPeerIds).length > 0 ||
            await this.readIsAdmitted(message)
        ) {
            return undefined;
        }
        if (sendsNack) {
            this.sendNack(message);
        }
        this.#dependencies.reportSentToNobody(message);
        return {
            code: 'unauthorized',
            message: `AL list send ${message.id.msgId} names no session of the audience its room admitted`
        };
    }

    /** Whether any instance admitted the send: its receipt has a head, or a store here holds its admission. */
    private async readIsAdmitted({ id: { msgId, senderId } }: ALMessage): Promise<boolean> {
        const { readReceiptView, readIngressAdmission } = this.#dependencies;
        return await readReceiptView({ originPeerId: senderId, msgId }) !== undefined ||
            await readIngressAdmission(msgId, senderId) !== undefined;
    }

    private sendNack(message: ALMessage): void {
        const { serverPeerId, clock, newControlId, liveDelivery, inboundLosses } = this.#dependencies;
        const nack = toWsQueueBoxServerSenderNack({
            serverPeerId,
            message,
            reason: 'unauthorized',
            serverSnapshotVersion: undefined,
            observedAtEpochMs: clock.nowMs(),
            controlMsgId: newControlId()
        }).right;
        if (
            nack !== undefined && liveDelivery.sendToResolvedPeer({ peerId: message.id.senderId, message: nack }) === 0
        ) {
            inboundLosses.recordDroppedUnreachableListNack();
        }
    }
}

/** A list that states the server, and does not skip it, has reached the one it names. */
function isStatedToServer(message: ALMessage, serverPeerId: string): boolean {
    const targets = message.targets;
    return targets?.mode === 'broadcast' && targets.recipientPeerIds?.includes(serverPeerId) === true &&
        targets.exceptPeerIds?.includes(serverPeerId) !== true;
}
