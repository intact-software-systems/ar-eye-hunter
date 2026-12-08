import { AL_MESSAGE_ENVELOPE_VERSION, type ALMessage } from '../../../al-contracts/al-contract.ts';
import { newALServerControlMessage } from '../../../al-contracts/al-control.ts';
import { resolveALFrozenRecipientsOutsideAudience } from '../../../al-contracts/al-frozen-multicast-audience.ts';
import { decodePersistedALMessageValue } from '../../../al-contracts/al-message-persistence-validation.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../../al-contracts/al-message-resource-limits.ts';
import { normalizeALQosPolicy, resolveALMessageExpireAtMs } from '../../../al-contracts/al-policy.ts';
import { computeALOutboundDefaultExpiresAtMs } from '../../../alm/outbound/to-al-outbound-message.ts';
import { fnv1a64 } from '../../../queuebox/AppQueueIdentity.ts';

export interface ToWsQueueBoxServerOrderingReportInput {
    /** The WS-leg row as its origin sent it, the origin's word included. */
    readonly message: ALMessage;
    /** The audience the server routed the row to at ingress; undefined when it captured none. */
    readonly audiencePeerIds: readonly string[] | undefined;
    /** The sessions of that audience the server sent nothing: the dequeue's drops, or the whole audience. */
    readonly droppedPeerIds: readonly string[];
    readonly serverPeerId: string;
    readonly nowMs: number;
}

/** One control id per reported row, so a repeated dequeue or a second instance sends the origin the same report. */
export function toWsQueueBoxServerOrderingReportControlId(originPeerId: string, msgId: string): string {
    return `al-ordering-report:${fnv1a64(JSON.stringify([originPeerId, msgId]))}`;
}

/**
 * The ordering report a WS-leg row that asked for one (`ordering.reportAudience`) earns: the audience the server routed
 * it to, its origin left out, and which of those sessions it sent nothing. A frozen recipient the routed audience left
 * out (B6) is named in both: the server sent it nothing. Undefined for a row that asked for none,
 * whose audience the server never captured, or whose audience a control cannot carry (past `collectionEntries`): the
 * origin's bounded wait then covers it. It lives as long as the row.
 */
export function toWsQueueBoxServerOrderingReport(input: ToWsQueueBoxServerOrderingReportInput): ALMessage | undefined {
    const { message } = input;
    const ordering = message.ordering;
    if (
        ordering?.reportAudience !== true || ordering.orderingKey === undefined || ordering.seq === undefined ||
        input.audiencePeerIds === undefined
    ) {
        return undefined;
    }
    const originPeerId = message.id.senderId;
    const leftOutPeerIds = resolveALFrozenRecipientsOutsideAudience(message, input.audiencePeerIds);
    const audiencePeerIds = [...input.audiencePeerIds, ...leftOutPeerIds].filter((peerId) => peerId !== originPeerId);
    const droppedPeerIds = [...input.droppedPeerIds, ...leftOutPeerIds];
    if (audiencePeerIds.length > AL_MESSAGE_RESOURCE_LIMITS.collectionEntries) {
        return undefined;
    }
    const id = {
        v: AL_MESSAGE_ENVELOPE_VERSION,
        msgId: toWsQueueBoxServerOrderingReportControlId(originPeerId, message.id.msgId),
        senderId: input.serverPeerId,
        ts: input.nowMs,
        traceId: message.id.traceId
    };
    const control = newALServerControlMessage(id, {
        type: 'ordering-report',
        payload: {
            msgId: message.id.msgId,
            originPeerId,
            orderingKey: ordering.orderingKey,
            seq: ordering.seq,
            audiencePeerIds,
            droppedPeerIds: droppedPeerIds.filter((peerId) => audiencePeerIds.includes(peerId)),
            observedAtEpochMs: input.nowMs
        }
    });
    const expiresAtMs = resolveALMessageExpireAtMs(message, normalizeALQosPolicy(message).effective) ??
        computeALOutboundDefaultExpiresAtMs(message);
    return decodePersistedALMessageValue({ ...control, constraints: { expiresAtMs } });
}
