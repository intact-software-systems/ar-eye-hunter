import type { ALInboundMessageRuntime } from '../../../alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundParkLosses } from '../../../alm/inbound/lane/al-inbound-park-losses.ts';
import type { ALOutboundMessageRuntime } from '../../../alm/outbound/al-outbound-message-runtime.ts';
import { WsQueueBoxServerUnreachableListRefusal } from '../ingress/ws-queue-box-server-unreachable-list-refusal.ts';
import type { WsQueueBoxServerClusterPublication } from '../ws-queue-box-server-cluster-publication.ts';
import { WsQueueBoxServerControlDelivery } from '../ws-queue-box-server-control-delivery.ts';
import type { WsQueueBoxServerLiveDelivery } from '../ws-queue-box-server-live-delivery.ts';
import type { WsQueueBoxServerPreparedMessage } from '../ws-queue-box-server-outbound-planning.ts';
import { WsQueueBoxServerReceiptAggregation } from '../ws-queue-box-server-receipt-aggregation.ts';
import { readWsQueueBoxServerIngressAdmission } from './read-ws-queue-box-server-ingress-admission.ts';
import { resolveWsQueueBoxServerReceiptTerms } from './resolve-ws-queue-box-server-receipt-terms.ts';

type ServiceOwnedReceiptDependency =
    | 'serverPeerId'
    | 'receiptObserver'
    | 'receiptLosses'
    | 'clock'
    | 'random'
    | 'qosProvider'
    | 'recordStores'
    | 'readOwnPendingReceipt'
    | 'readOwnPendingAck';

export interface WsQueueBoxServerReceiptRoutingInput
    extends Pick<WsQueueBoxServerReceiptAggregation.Dependencies, ServiceOwnedReceiptDependency> {
    readonly inboundRuntime: ALInboundMessageRuntime.Resources;
    readonly inboundLosses: ALInboundParkLosses;
    readonly outboundRuntime: ALOutboundMessageRuntime<WsQueueBoxServerPreparedMessage>;
    readonly liveDelivery: WsQueueBoxServerLiveDelivery;
    readonly clusterPublication: WsQueueBoxServerClusterPublication;
    readonly reportSentToNobody: WsQueueBoxServerUnreachableListRefusal.Dependencies['reportSentToNobody'];
}

export interface WsQueueBoxServerReceiptRouting {
    readonly receipts: WsQueueBoxServerReceiptAggregation;
    readonly controlDelivery: WsQueueBoxServerControlDelivery;
    readonly unreachableLists: WsQueueBoxServerUnreachableListRefusal;
}

/** The owners of what the server answers a send's origin: its receipts, its controls and its refusal of a list. */
export function createWsQueueBoxServerReceiptRouting(
    input: WsQueueBoxServerReceiptRoutingInput
): WsQueueBoxServerReceiptRouting {
    const { serverPeerId, clock, inboundRuntime, inboundLosses, outboundRuntime, liveDelivery } = input;
    const { newControlId } = inboundRuntime.effectPreparation;
    const readIngressAdmission = createIngressAdmissionReader(input);
    const receipts = new WsQueueBoxServerReceiptAggregation({
        serverPeerId,
        receiptObserver: input.receiptObserver,
        receiptLosses: input.receiptLosses,
        clock,
        random: input.random,
        newControlId,
        qosProvider: input.qosProvider,
        queueEngine: inboundRuntime.queueEngine,
        recordStores: input.recordStores,
        readIngressAdmission,
        enqueueOutbox: (message, plan) => outboundRuntime.enqueueIfAbsent(message, plan),
        liveDelivery,
        acceptServerControl: (message) => outboundRuntime.acceptControlMessage(message, 'peer'),
        acceptServerReceipt: (control) => outboundRuntime.acceptServerControl(control),
        readOwnPendingReceipt: input.readOwnPendingReceipt,
        readOwnPendingAck: input.readOwnPendingAck
    });
    const controlDelivery = new WsQueueBoxServerControlDelivery({
        liveDelivery,
        clusterPublication: input.clusterPublication,
        outbound: outboundRuntime,
        inboundLosses
    });
    const unreachableLists = new WsQueueBoxServerUnreachableListRefusal({
        serverPeerId,
        clock,
        newControlId,
        liveDelivery,
        inboundLosses,
        reportSentToNobody: input.reportSentToNobody,
        readReceiptView: (ref) => receipts.readReceiptView(ref),
        readIngressAdmission
    });
    return { receipts, controlDelivery, unreachableLists };
}

function createIngressAdmissionReader(
    { serverPeerId, clock, qosProvider, inboundRuntime }: WsQueueBoxServerReceiptRoutingInput
): WsQueueBoxServerReceiptAggregation.Dependencies['readIngressAdmission'] {
    const stores = [inboundRuntime.volatileStores?.admissionStore, inboundRuntime.admissionStore]
        .filter((store) => store !== undefined);
    return async (msgId, originPeerId) =>
        await readWsQueueBoxServerIngressAdmission({
            stores,
            reference: { senderId: originPeerId, msgId },
            nowMs: clock.nowMs(),
            asksReceipt: (message, senderId) =>
                resolveWsQueueBoxServerReceiptTerms({
                    message,
                    originPeerId: senderId,
                    serverPeerId,
                    qosProvider
                }) !== undefined
        });
}
