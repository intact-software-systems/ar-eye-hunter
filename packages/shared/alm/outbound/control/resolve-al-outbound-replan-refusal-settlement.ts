import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALDeliveryAdmissionVerdict } from '../../delivery/al-delivery-lifecycle.ts';
import type { ALOutboundMessageReadDto } from '../admission/al-outbound-admission-store.ts';
import type { ALOutboundDropReasonCode, ALOutboundSettlementFact } from '../al-outbound-message-runtime.ts';
import type { ALOutboundComputedDto, ALOutboundComputeIntent } from '../compute-al-outbound-dispatch.ts';
import { toALOutboundReadMessageEndBundle } from '../message-end/to-al-outbound-message-end-bundle.ts';

/** A dropped plan's computed verdict, and the dispatch read and intent it was decided on. */
export interface ToALOutboundReplanRefusalComputedInput<TPrepared> {
    readonly computed: ALOutboundComputedDto<TPrepared>;
    readonly read: Pick<
        ALOutboundMessageReadDto<TPrepared>,
        'msg' | 'plan' | 'clientRecord' | 'messageVersion' | 'storedMessage' | 'pendingAck' | 'firstHopWait'
    >;
    readonly intent: ALOutboundComputeIntent;
}

/** A re-plan's refusal: the verdict it states, and the drop code its planner gave it. */
export interface ALOutboundReplanRefusal {
    readonly verdict: ALDeliveryAdmissionVerdict;
    readonly dropReasonCode: ALOutboundDropReasonCode | undefined;
}

/**
 * Where a stored message is re-planned: its dispatch's own compute intent, its receipt's ack-timeout retry, the
 * first-hop retry of a send its own hop has not answered for yet, or a dequeue of a message whose receipt row is
 * already open, which only a dispatch that committed copies of it, or the trusted server's receipt for it, opens.
 */
export type ALOutboundReplanSite =
    | ALOutboundComputeIntent
    | 'ack-timeout'
    | 'first-hop-timeout'
    | 'dequeue-open-receipt';

/** The site of a dispatch's re-plan: a dequeue whose read holds an open receipt row re-plans a message already sent. */
export function resolveALOutboundDispatchReplanSite<TPrepared>(
    intent: ALOutboundComputeIntent,
    read: Pick<ALOutboundMessageReadDto<TPrepared>, 'pendingAck'>
): ALOutboundReplanSite {
    return intent === 'dequeue' && read.pendingAck !== undefined ? 'dequeue-open-receipt' : intent;
}

/**
 * A re-plan of a stored message its carrier refuses because the sender holds no `publish` any more ends the message
 * at every site (S3-R8), as the trusted server's own `no-publish-grant` refusal of a send does: a revoke is a terminal
 * policy fact, so the handle settles `rejected`. A dequeue also ends an `unsupported` re-plan (S8ii-R2): a held send its
 * carrier cannot take, as a keyless counted recipient or a room past the RTC room limit makes it, has no fallback to
 * wait for. So does the `unreachable-list` of a held list that names nobody in the room its dequeue first reads (D1433),
 * which reads `unauthorized`. Every other refusal, and an `unsupported` one met by a retransmit, a timeout retry or a
 * dequeue of a message whose receipt is open, keeps its silent drop: the receipt runs on, under its `ack-timeout` work
 * when a dispatch opened it, or, opened by the server's receipt, with no local timer: the server's terminal receipt
 * ends it, or else it lapses with the message's deadline.
 */
export function resolveALOutboundReplanRefusalSettlement(
    msg: ALMessage,
    { verdict, dropReasonCode }: ALOutboundReplanRefusal,
    site: ALOutboundReplanSite
): ALOutboundSettlementFact | undefined {
    const settles = dropReasonCode === 'no-publish-grant' ||
        ((dropReasonCode === 'unsupported' || dropReasonCode === 'unreachable-list') && site === 'dequeue');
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
    if (
        input.intent === 'enqueue' ||
        resolveALOutboundReplanRefusalSettlement(
                read.msg,
                { verdict: computed.verdict, dropReasonCode: read.plan.dropReasonCode },
                resolveALOutboundDispatchReplanSite(input.intent, read)
            ) === undefined
    ) {
        return computed;
    }
    return { ...computed, msg: read.msg, bundle: toALOutboundReadMessageEndBundle<TPrepared>(read.msg, read) };
}
