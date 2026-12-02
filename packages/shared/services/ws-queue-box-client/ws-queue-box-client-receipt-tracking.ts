import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { decodeALControlMessage } from '../../al-contracts/al-control.ts';
import { resolveALFrozenMulticastAudience } from '../../al-contracts/al-frozen-multicast-audience.ts';
import type { ALQosEffectivePolicy } from '../../al-contracts/al-policy.ts';
import { isALUnicastAddressedTo } from '../../al-contracts/is-al-unicast-addressed-to.ts';
import { isALLogicalReceiptMode } from '../../al-contracts/validate-al-ack-support.ts';
import type {
    ALOutboundAckTrackingPlan,
    ALOutboundFirstHopTrackingPlan,
    ALOutboundMessageRuntime
} from '../../alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundControlAdmissionResult } from '../../alm/outbound/control/read-al-outbound-recipient-proof.ts';

/**
 * The receipt a WS send tracks. The server is the one hop a WS origin has (R-S3a-4): a unicast addressed to the server
 * and every `hop` or `subtree` send expect the server's own ACK. A `receiver` send to a session or a room, and a
 * `leader` room send, expect nobody yet: the server's `admitted` receipt names the frozen audience the row is created
 * from (D53), the leader alone for a `leader` send. With no server id known (a server that predates S3c-i), a send
 * tracks what it did before: a unicast its addressee, a room send nothing unless it asks `receiver` or `leader`.
 */
export function toWsQueueBoxClientAckTrackingPlan(
    effective: ALQosEffectivePolicy,
    msg: ALMessage,
    serverPeerId: string | undefined
): ALOutboundAckTrackingPlan | undefined {
    const receiptAudience = toReceiptAudience(effective, msg, serverPeerId);
    if (effective.ack.algo === 'none' || receiptAudience === undefined) {
        return undefined;
    }
    return {
        enabled: true,
        timeoutMs: effective.ack.opts.timeoutMs,
        maxAttempts: effective.retry.algo === 'none' ? 0 : effective.retry.opts.maxAttempts,
        expectedPeerIds: receiptAudience,
        nextHopPeerIds: receiptAudience,
        mode: effective.ack.algo
    };
}

/**
 * The first hop a WS send waits on: every receipted send the receipt above expects nobody for at dispatch, a `receiver`
 * or `leader` room send and a `receiver` unicast to a session alike. Until the server answers for it, only this client
 * can write it again; from the server's first receipt on, the server's receipts own its schedule. A send with no
 * retries to spend, or one whose frozen audience is empty and so complete at admission, waits on nothing.
 */
export function toWsQueueBoxClientFirstHopTrackingPlan(
    effective: ALQosEffectivePolicy,
    msg: ALMessage,
    serverPeerId: string | undefined
): ALOutboundFirstHopTrackingPlan | undefined {
    const waits = serverPeerId !== undefined &&
        isALLogicalReceiptMode(effective.ack.algo) &&
        !isALUnicastAddressedTo(msg, serverPeerId) &&
        effective.ack.opts.timeoutMs > 0 &&
        effective.retry.algo !== 'none' &&
        effective.retry.opts.maxAttempts > 0 &&
        resolveALFrozenMulticastAudience(msg.targets)?.recipientPeerIds.length !== 0;
    return waits
        ? { timeoutMs: effective.ack.opts.timeoutMs, maxAttempts: effective.retry.opts.maxAttempts }
        : undefined;
}

function toReceiptAudience(
    effective: ALQosEffectivePolicy,
    msg: ALMessage,
    serverPeerId: string | undefined
): readonly string[] | undefined {
    const targets = msg.targets;
    if (targets === undefined) {
        return undefined;
    }
    if (serverPeerId === undefined) {
        return toServerUnknownReceiptAudience(effective, targets);
    }
    return isALUnicastAddressedTo(msg, serverPeerId) || !isALLogicalReceiptMode(effective.ack.algo)
        ? [serverPeerId]
        : [];
}

function toServerUnknownReceiptAudience(
    effective: ALQosEffectivePolicy,
    targets: NonNullable<ALMessage['targets']>
): readonly string[] | undefined {
    if (targets.mode === 'unicast') {
        return isALLogicalReceiptMode(effective.ack.algo) ? [] : [targets.toPeerId];
    }
    return isALLogicalReceiptMode(effective.ack.algo) ? [] : undefined;
}

/**
 * A control the WS client admitted from its server: a receipt moves the receipt row of the origin, an ordering
 * report the shared head its carriers read, and every other control goes to control admission as the word of the
 * trusted server. The WS server never relays a peer NACK, so a NACK here is the verdict of the server itself as the
 * relay.
 */
export async function acceptWsQueueBoxClientControlMessage<TPrepared>(
    outboundRuntime: ALOutboundMessageRuntime<TPrepared>,
    msg: ALMessage
): Promise<ALOutboundControlAdmissionResult> {
    switch (decodeALControlMessage(msg).right?.type) {
        case 'receipt':
            return await outboundRuntime.acceptReceipt(msg);
        case 'ordering-report':
            return await outboundRuntime.acceptOrderingReport(msg);
        default:
            return await outboundRuntime.acceptControlMessage(msg, 'trusted-server');
    }
}
