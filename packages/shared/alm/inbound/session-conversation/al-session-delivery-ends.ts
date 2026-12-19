import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALMessageHandlingPlan } from '../../../al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '../../../al-contracts/al-runtime.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import { toALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';
import type { ALInboundOrderedDelivery } from '../al-inbound-ordered-delivery.ts';
import type { ALPersistedInboundEffect } from '../al-inbound-work-entry.ts';
import type { ALInboundConversationLook } from './al-session-conversation-look.ts';
import {
    isALSessionClaimAfterHanding,
    resolveALSessionDeliveryEnd,
    toALSessionCopyExpiresAtMs,
    type ALSessionDeliveryEnd,
    type ALSessionDeliveryStage
} from './resolve-al-session-delivery-end.ts';

export namespace ALSessionDeliveryEnds {
    export interface Dependencies {
        readonly orderingObserver: ALOrderingObserver;
        readonly clock: ALInboundMessageRuntime.Clock;
        readonly conversationLook: Pick<
            ALInboundConversationLook,
            'noteHandedUnrecorded' | 'isHandedUnrecorded' | 'noteDelivered'
        >;
    }

    /** A local delivery's copy under its claim: the message and its plan, its row, and whether the claim took over. */
    export interface Claimed {
        readonly msg: ALMessage;
        readonly plan: ALMessageHandlingPlan;
        readonly effect: Pick<ALPersistedInboundEffect, 'deliverableUntilMs' | 'leaseUntilMs' | 'attempts'>;
        readonly recovered: boolean;
    }
}

/**
 * At a session, how an ordered copy's local delivery ends in its place (`resolveALSessionDeliveryEnd`), and the copies
 * its lane handed to the app with no delivery recorded; elsewhere every copy is handed on as planned.
 */
export class ALSessionDeliveryEnds {
    private readonly dependencies: ALSessionDeliveryEnds.Dependencies;

    constructor(dependencies: ALSessionDeliveryEnds.Dependencies) {
        this.dependencies = dependencies;
    }

    resolveEnd(copy: ALSessionDeliveryEnds.Claimed, stage: ALSessionDeliveryStage): ALSessionDeliveryEnd | undefined {
        const trackKey = toALOrderingTrackKey(copy.msg);
        if (this.dependencies.orderingObserver !== 'addressed' || trackKey === undefined) {
            return undefined;
        }
        const handedHere = this.dependencies.conversationLook.isHandedUnrecorded(
            trackKey,
            toALInboundMessageReference(copy.msg)
        );
        return resolveALSessionDeliveryEnd({
            nowMs: this.dependencies.clock.nowMs(),
            deliverableUntilMs: copy.effect.deliverableUntilMs,
            expiresAtMs: toALSessionCopyExpiresAtMs(copy.msg, copy.plan.effective),
            handedBefore: isALSessionClaimAfterHanding({ recovered: copy.recovered, attempts: copy.effect.attempts }) ||
                handedHere,
            leaseUntilMs: copy.effect.leaseUntilMs
        }, stage);
    }

    /**
     * How the claim of a copy the app was handed ended. With no delivery recorded -- the handler failed or asked for it
     * again, or every completion write was lost -- no row can say it was handed, so the lane notes it
     * (`ALSessionHandedCopies`); a completion at a position drops every copy it passed.
     */
    noteAnswered(
        msg: ALMessage,
        completion: ALInboundOrderedDelivery.Completion
    ): ALInboundOrderedDelivery.Completion {
        const trackKey = toALOrderingTrackKey(msg);
        const seq = msg.ordering?.seq;
        if (completion !== 'retry') {
            if (completion.position !== undefined) {
                this.dependencies.conversationLook.noteDelivered(completion.position);
            }
        }
        else if (trackKey !== undefined && seq !== undefined) {
            this.dependencies.conversationLook.noteHandedUnrecorded(trackKey, {
                seq,
                message: toALInboundMessageReference(msg)
            });
        }
        return completion;
    }
}
