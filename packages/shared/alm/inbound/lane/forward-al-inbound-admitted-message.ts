import { NonRetryableException } from '../../../queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import type { ALInboundDeliveryObservation } from '../al-inbound-admitted-delivery.ts';
import { shouldRetryALInboundDelivery } from '../al-inbound-effect-intent.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';
import { AL_INBOUND_COMPLETED_OFF_TRACK, type ALInboundOrderedDelivery } from '../al-inbound-ordered-delivery.ts';

/** One forward row as it runs: the forward its admission wrote, or a retried copy owed to `retryPeerIds` only. */
export interface ALInboundAdmittedForward {
    readonly observed: ALInboundDeliveryObservation;
    readonly fromPeerId: string;
    readonly retryPeerIds: readonly string[] | undefined;
    readonly attemptIdentity: string;
    readonly expireAtTimestamp: number;
}

export interface ForwardALInboundAdmittedMessageDependencies
    extends Pick<ALInboundMessageRuntime.Dependencies, 'clock' | 'forwardMessage' | 'forwardRetriedCopy'> {
    readonly signal: AbortSignal;
}

/** Forwards an admitted copy its plan forwards, before it expires; it completes off any track. */
export async function forwardALInboundAdmittedMessage(
    dependencies: ForwardALInboundAdmittedMessageDependencies,
    forward: ALInboundAdmittedForward
): Promise<ALInboundOrderedDelivery.Completion> {
    const { msg, plan } = forward.observed;
    if (dependencies.signal.aborted || shouldRetryALInboundDelivery(plan)) {
        return 'retry';
    }
    if (forward.expireAtTimestamp <= dependencies.clock.nowMs()) {
        throw new NonRetryableException('Inbound message expired before forwarding');
    }
    if (plan.dropReason || !plan.forwarding.enabled) {
        return AL_INBOUND_COMPLETED_OFF_TRACK;
    }
    const forwarded = forward.retryPeerIds === undefined
        ? await dependencies.forwardMessage?.({
            msg,
            fromPeerId: forward.fromPeerId,
            plan,
            source: forward.observed.source
        })
        : await dependencies.forwardRetriedCopy?.({
            msg,
            fromPeerId: forward.fromPeerId,
            toPeerIds: forward.retryPeerIds,
            attemptIdentity: forward.attemptIdentity
        });
    return forwarded === 'retry' ? 'retry' : AL_INBOUND_COMPLETED_OFF_TRACK;
}
