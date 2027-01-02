import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALMessageHandlingPlan } from '../../../al-contracts/al-policy.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { notifyConcurrentListeners } from '../../../cache/async-notifications.ts';
import { toError } from '../../../resilience/to-error.ts';
import type { OnInboxMessageCallback } from '../../../services/queue-message-callbacks.ts';
import type { ALInboundPlanningObservations } from '../al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';
import { toALInboundSourcePeerId } from '../al-inbound-source-validation.ts';
import { resolveALInboundRetriedCopyNextHopPeerIds } from '../retried-copy/compute-al-inbound-copy-changes.ts';
import { toLiveStreamKey } from './al-newest-live-values.ts';
import { ALWaitingMessages } from './al-waiting-messages.ts';
import { toALInboundAdmissionAcceptance } from './to-al-inbound-admission-acceptance.ts';

export namespace ALInboundLiveValues {
    export interface Dependencies extends
        Pick<
            ALInboundMessageRuntime.Dependencies,
            | 'appHandOvers'
            | 'clock'
            | 'effectPreparation'
            | 'forwardMessage'
            | 'forwardRetriedCopy'
            | 'newestLiveValues'
            | 'planIncomingMessage'
            | 'readHeldRouteServedPeerIds'
            | 'verifyPublicationProof'
        > {
        /** The consumers registered now that take the message; none while it must wait for one. */
        readonly readConsumers: (msg: ALMessage) => readonly OnInboxMessageCallback[];
    }
}

/**
 * Judges each live value as it arrives, and in that turn hands it to its consumers and passes it on to the next pages.
 * It goes through no store and no lane, so it waits for no other message and for no listener, not even for one that still
 * handles the value before it. Only the newest value of a stream nobody here listens for yet is kept, in memory. The
 * unfinished calls of listeners are not counted, as for fast messages (D1426).
 */
export class ALInboundLiveValues {
    private readonly dependencies: ALInboundLiveValues.Dependencies;
    /** The newest value of each stream that has no consumer yet. */
    private readonly waiting: ALWaitingMessages;
    /** Where each waiting value came from: its room is judged again when a consumer comes. */
    private readonly sources = new WeakMap<ALMessage, ALInboundMessageRuntime.Source>();
    private disposed = false;

    constructor(dependencies: ALInboundLiveValues.Dependencies) {
        this.dependencies = dependencies;
        this.waiting = new ALWaitingMessages(dependencies.clock, toLiveStreamKey);
    }

    async admit(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source
    ): Promise<ALInboundMessageRuntime.Acceptance> {
        const { appHandOvers, clock, newestLiveValues, planIncomingMessage } = this.dependencies;
        await this.dependencies.verifyPublicationProof?.(msg);
        if (this.disposed) {
            return { kind: 'disposed' };
        }
        // Nothing is awaited from here on, so no other value, over either carrier, comes between judging and taking.
        const nowMs = clock.nowMs();
        const supersedenceObservation = newestLiveValues.observe(msg, nowMs);
        const plan = planIncomingMessage(msg, source, {
            nowMs,
            copy: 'arriving',
            dedupSeen: newestLiveValues.getNewestMsgId(msg) === msg.id.msgId || appHandOvers.isHanded(msg.id),
            supersedenceObservation
        });
        if ((resolveALMessageExpireAtMs(msg, plan.effective) ?? Infinity) <= nowMs) {
            return { kind: 'not-admitted', reason: 'expired' };
        }
        const acceptance = toALInboundAdmissionAcceptance(plan, 'handed-on');
        if (acceptance.kind === 'duplicate') {
            void logFailure(
                this.forwardToAddedPeers(msg, source, { nowMs, copy: 'arriving', supersedenceObservation })
            );
        }
        if (acceptance.kind !== 'admitted') {
            return acceptance;
        }
        if (!this.take(msg, source, plan)) {
            return { kind: 'not-admitted', reason: 'overloaded', dropReasonCode: 'overloaded' };
        }
        newestLiveValues.accept(msg, nowMs);
        return acceptance;
    }

    /** A consumer was registered: once the turn that registered it ends, so those registered with it hear the values too. */
    release(): void {
        queueMicrotask(() => this.handOnWaiting());
    }

    dispose(): void {
        this.disposed = true;
    }

    /** Hands on what a consumer registered now takes, unless it expired, the other carrier brought a newer one or its room refuses it now. */
    private handOnWaiting(): void {
        for (let msg = this.takeWaiting(); msg !== undefined; msg = this.takeWaiting()) {
            const nowMs = this.dependencies.clock.nowMs();
            const plan = this.dependencies.planIncomingMessage(msg, this.sources.get(msg)!, {
                nowMs,
                copy: 'admitted',
                supersedenceObservation: this.dependencies.newestLiveValues.observe(msg, nowMs)
            });
            if (plan.localDelivery.enabled) {
                this.handOn(msg);
            }
        }
    }

    /** Shows the value here and passes it on, as its plan says; `false` when it must wait here and there is no room. */
    private take(msg: ALMessage, source: ALInboundMessageRuntime.Source, plan: ALMessageHandlingPlan): boolean {
        const isTaken = !plan.localDelivery.enabled || this.handOn(msg) || this.keepWaiting(msg, source);
        if (plan.forwarding.enabled) {
            void logFailure(this.forward(msg, source, plan));
        }
        return isTaken;
    }

    /** Starts every consumer's call and waits for none; `false` when no consumer takes the value. */
    private handOn(msg: ALMessage): boolean {
        const consumers = this.dependencies.readConsumers(msg);
        if (consumers.length === 0) {
            return false;
        }
        this.dependencies.appHandOvers.noteHanded(msg.id);
        const entry = this.dependencies.effectPreparation.createInboxEntry(msg);
        void notifyConcurrentListeners(
            consumers.map((consumer) => async (value: ALMessage) => await consumer.onMessage(value, entry)),
            msg,
            (failure) => console.error('A consumer of a live value failed', failure)
        );
        return true;
    }

    private keepWaiting(msg: ALMessage, source: ALInboundMessageRuntime.Source): boolean {
        this.sources.set(msg, source);
        this.waiting.removeExpired();
        this.waiting.remove(msg);
        return this.waiting.add(msg);
    }

    private takeWaiting(): ALMessage | undefined {
        return this.disposed
            ? undefined
            : this.waiting.takeNext((msg) => this.dependencies.readConsumers(msg).length > 0);
    }

    private async forward(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source,
        plan: ALMessageHandlingPlan
    ): Promise<void> {
        await this.dependencies.forwardMessage?.({
            msg,
            fromPeerId: toALInboundSourcePeerId(source, msg),
            plan,
            source
        });
    }

    /**
     * A repeat of a value goes on to the pages a newer layout added since it was passed on (D1439), unless `observations`
     * know a newer value of its stream.
     */
    private async forwardToAddedPeers(
        msg: ALMessage,
        source: ALInboundMessageRuntime.Source,
        observations: ALInboundPlanningObservations
    ): Promise<void> {
        const servedPeerIds = this.dependencies.readHeldRouteServedPeerIds?.(msg);
        if (servedPeerIds === undefined) {
            return;
        }
        const plan = this.dependencies.planIncomingMessage(msg, source, observations);
        const toPeerIds = resolveALInboundRetriedCopyNextHopPeerIds(plan, servedPeerIds);
        if (toPeerIds.length > 0) {
            await this.dependencies.forwardRetriedCopy?.({
                msg,
                fromPeerId: toALInboundSourcePeerId(source, msg),
                toPeerIds,
                attemptIdentity: msg.id.msgId
            });
        }
    }
}

/** Nobody waits for a value to be passed on, so a failure of it is only logged. */
async function logFailure(passingOn: Promise<void>): Promise<void> {
    try {
        await passingOn;
    }
    catch (caught) {
        console.error('A live value could not be passed on', toError(caught));
    }
}
