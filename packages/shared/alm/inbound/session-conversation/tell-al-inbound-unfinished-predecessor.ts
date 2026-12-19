import type { ALInboundDeliveryCompletion } from '../admission/al-inbound-delivery-progress.ts';
import { retryALInboundLostWrite } from '../admission/retry-al-inbound-lost-write.ts';
import type { ALInboundAdmissionStore } from '../al-inbound-admission-store.ts';
import type { ALInboundUnfinishedPredecessor } from '../al-inbound-durable-effect-store.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';
import { toALDeliveryCarrier } from '../al-inbound-source-validation.ts';
import type { ALInboundConversationLook } from './al-session-conversation-look.ts';
import { resolveALSessionUndeliveredReason } from './resolve-al-session-delivery-end.ts';

export interface TellALInboundUnfinishedPredecessorDependencies {
    readonly admissionStore: Pick<ALInboundAdmissionStore, 'readBufferedRelease' | 'commitDeliveryCompletion'>;
    readonly clock: ALInboundMessageRuntime.Clock;
    readonly signal: AbortSignal;
    /** Told of the notice the completion stored, so the session's look tells it. */
    readonly conversationLook: Pick<ALInboundConversationLook, 'noteNotice'>;
}

/**
 * Tells a session's predecessor whose delivery ended for good in its place: the completion that deletes its slot
 * stores its notice, a handed copy's (`resolveALSessionUndeliveredReason`), as a refusal's does
 * (`computeALInboundDeliveryCompletionMutations`). The row's status alone decides it, read by the delivery after it,
 * so a tab that died in the last attempt's handler is told of as one whose handler threw. Hands the work back (`retry`): the delivery goes on once the notice is told. A
 * slot that names another row or none now was told or moved on meanwhile; the next read decides again.
 */
export async function tellALInboundUnfinishedPredecessor(
    dependencies: TellALInboundUnfinishedPredecessorDependencies,
    predecessor: ALInboundUnfinishedPredecessor
): Promise<'retry'> {
    await retryALInboundLostWrite({
        attempt: () => tellOnce(dependencies, predecessor),
        isLostWrite: (attempt) => attempt === 'conflict'
    });
    return 'retry';
}

async function tellOnce(
    dependencies: TellALInboundUnfinishedPredecessorDependencies,
    predecessor: ALInboundUnfinishedPredecessor
): Promise<'conflict' | 'retry'> {
    const { trackKey, seq } = predecessor;
    const read = await dependencies.admissionStore.readBufferedRelease({
        trackKey,
        seq,
        nowMs: dependencies.clock.nowMs()
    });
    const progress = read?.observations.deliveryProgress?.value;
    if (
        read === undefined || progress === undefined || read.snapshot.delivery?.effectId !== predecessor.effectId ||
        dependencies.signal.aborted
    ) {
        return 'retry';
    }
    const message = { senderId: read.snapshot.msg.id.senderId, msgId: read.snapshot.msg.id.msgId };
    const dropped: ALInboundDeliveryCompletion['dropped'] = {
        dropped: [{ seq, message }],
        reason: resolveALSessionUndeliveredReason({ handed: true }),
        carrier: toALDeliveryCarrier(read.source)
    };
    const status = await dependencies.admissionStore.commitDeliveryCompletion({
        trackKey,
        seq,
        observedSlot: read.snapshot,
        observedProgress: progress,
        undeliveredOwner: null,
        readyThrough: progress.completedThrough,
        dropped
    });
    if (status === 'conflict') {
        return 'conflict';
    }
    dependencies.conversationLook.noteNotice(trackKey, message);
    return 'retry';
}
