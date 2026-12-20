import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALMessageHandlingPlan } from '../../../al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '../../../al-contracts/al-runtime.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import { toALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';
import type { ALInboundOrderedDelivery } from '../al-inbound-ordered-delivery.ts';
import type { ALPersistedInboundEffect } from '../al-inbound-work-entry.ts';
import type { ALSessionAppHandOvers } from './al-session-app-hand-overs.ts';
import type { ALInboundConversationLook } from './al-session-conversation-look.ts';
import {
    resolveALSessionDeliveryEnd,
    toALSessionCopyExpiresAtMs,
    type ALSessionDeliveryEnd,
    type ALSessionDeliveryStage
} from './resolve-al-session-delivery-end.ts';

export namespace ALSessionDeliveryEnds {
    export interface Dependencies {
        readonly orderingObserver: ALOrderingObserver;
        readonly clock: ALInboundMessageRuntime.Clock;
        readonly conversationLook: Pick<ALInboundConversationLook, 'noteNotice' | 'noteDelivered'>;
        readonly appHandOvers: ALSessionAppHandOvers;
    }

    /**
     * A local delivery's copy under its claim: the message and its plan, its row, whether the claim took over, and when
     * its lease ends (`ALInboundHeldClaim.getLeaseUntilMs`).
     */
    export interface Claimed {
        readonly msg: ALMessage;
        readonly plan: ALMessageHandlingPlan;
        readonly effect: Pick<ALPersistedInboundEffect, 'deliverableUntilMs'>;
        readonly recovered: boolean;
        readonly leaseUntilMs: number;
    }
}

/**
 * At a session, how an ordered copy's local delivery ends in its place (`resolveALSessionDeliveryEnd`), judged by
 * whether this tab handed it to its app (`ALSessionAppHandOvers`); elsewhere every copy is handed on as planned.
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
        const handedHere = this.dependencies.appHandOvers.isHanded(toALInboundMessageReference(copy.msg));
        return resolveALSessionDeliveryEnd({
            nowMs: this.dependencies.clock.nowMs(),
            deliverableUntilMs: copy.effect.deliverableUntilMs,
            expiresAtMs: toALSessionCopyExpiresAtMs(copy.msg, copy.plan.effective),
            handedBefore: copy.recovered || handedHere,
            leaseUntilMs: copy.leaseUntilMs
        }, stage);
    }

    /**
     * How the claim of a copy the app was handed ended. With no delivery recorded -- the handler failed or asked for it
     * again, or every completion write was lost -- the tab's record notes it handed, whichever consumer took it, and the
     * look is told of it, so it tells the copy once its rows are gone.
     */
    noteAnswered(
        msg: ALMessage,
        completion: ALInboundOrderedDelivery.Completion
    ): ALInboundOrderedDelivery.Completion {
        const trackKey = toALOrderingTrackKey(msg);
        if (completion !== 'retry') {
            if (completion.position !== undefined) {
                this.dependencies.conversationLook.noteDelivered(completion.position);
            }
        }
        else if (trackKey !== undefined) {
            const handed = toALInboundMessageReference(msg);
            this.dependencies.appHandOvers.noteHanded(handed);
            this.dependencies.conversationLook.noteNotice(trackKey, handed);
        }
        return completion;
    }
}
