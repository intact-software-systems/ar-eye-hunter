import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { EntityStatus, type ResourceEntry } from '../../../queuebox/ResourceEntry.ts';
import type { ALDeliveryAdmissionVerdict } from '../../delivery/al-delivery-lifecycle.ts';
import type { ALOutboundMessageReadDto } from '../admission/al-outbound-admission-store.ts';
import type { ALOutboundSettlementFact } from '../al-outbound-message-runtime.ts';
import type { ALOutboundComputedDto, ALOutboundComputeIntent } from '../compute-al-outbound-dispatch.ts';
import { toALOutboundReadMessageEndBundle } from '../message-end/to-al-outbound-message-end-bundle.ts';

/** A dropped plan's computed verdict, and the dispatch read and intent it was decided on. */
export interface ToALOutboundReplanRefusalComputedInput<TPrepared> {
    readonly computed: ALOutboundComputedDto<TPrepared>;
    readonly read: Pick<
        ALOutboundMessageReadDto<TPrepared>,
        'msg' | 'canonicalEntry' | 'clientRecord' | 'messageVersion' | 'storedMessage' | 'pendingAck' | 'firstHopWait'
    >;
    readonly intent: ALOutboundComputeIntent;
}

/**
 * Where a stored message is re-planned: its dispatch's own compute intent, a dequeue of a message an earlier dispatch
 * already sent, its receipt's ack-timeout retry, or the first-hop retry of a send its own hop has not answered for yet.
 */
export type ALOutboundReplanSite = ALOutboundComputeIntent | 'sent-dequeue' | 'ack-timeout' | 'first-hop-timeout';

/**
 * A dequeue whose canonical row a dispatch already completed re-plans a message that was sent: a reload between the
 * dispatch's commit and its queue row's completion runs the dequeue again.
 */
export function resolveALOutboundDispatchReplanSite(
    intent: ALOutboundComputeIntent,
    canonicalEntry: ResourceEntry | undefined
): ALOutboundReplanSite {
    return intent === 'dequeue' && canonicalEntry?.status === EntityStatus.COMPLETED ? 'sent-dequeue' : intent;
}

/**
 * A re-plan of a stored message its carrier refuses because the sender holds no `publish` any more ends the message
 * at every site (S3-R8), as the trusted server's own `no-publish-grant` refusal of a send does: a revoke is a terminal
 * policy fact, so the handle settles `rejected`. A first dequeue also ends an `unsupported` re-plan (S8ii-R2): a held
 * send its carrier cannot take, as a keyless counted recipient or a room past the RTC room limit makes it, has no
 * fallback to wait for. Every other refusal, and an `unsupported` one met by a dequeue of a message already sent, a
 * retransmit or a timeout retry, keeps its silent drop, so the receipt runs on to `receipt-exhausted`.
 */
export function resolveALOutboundReplanRefusalSettlement(
    msg: ALMessage,
    verdict: ALDeliveryAdmissionVerdict,
    site: ALOutboundReplanSite
): ALOutboundSettlementFact | undefined {
    const settles = verdict.kind === 'refused' &&
        (verdict.reason === 'no-publish-grant' || (verdict.reason === 'unsupported' && site === 'dequeue'));
    return settles
        ? { kind: 'admission', msgId: msg.id.msgId, traceId: msg.id.traceId, verdict, trackedReceiptAlgo: 'none' }
        : undefined;
}

/**
 * The commit a dequeue or retransmit makes of a refusal its site settles: it ends the message under the versions
 * its decision read, so a same-sender commit since conflicts and the retried work decides again, and its success states
 * the refusal. A first admission commits nothing: the dispatch refuses it at once. Any other drop keeps its verdict alone.
 */
export function toALOutboundReplanRefusalComputed<TPrepared>(
    input: ToALOutboundReplanRefusalComputedInput<TPrepared>
): ALOutboundComputedDto<TPrepared> {
    const { computed, read } = input;
    const site = resolveALOutboundDispatchReplanSite(input.intent, read.canonicalEntry);
    if (
        input.intent === 'enqueue' ||
        resolveALOutboundReplanRefusalSettlement(read.msg, computed.verdict, site) === undefined
    ) {
        return computed;
    }
    return { ...computed, msg: read.msg, bundle: toALOutboundReadMessageEndBundle<TPrepared>(read.msg, read) };
}
