import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALPeerControlMessage } from '../../al-contracts/al-control.ts';
import {
    isALMarkedGranted,
    resolveALFrozenMulticastAudience
} from '../../al-contracts/al-frozen-multicast-audience.ts';
import type { ALQosEffectivePolicy } from '../../al-contracts/al-policy.ts';
import { toALNarrowResendMessage } from '../../al-contracts/narrow-resend/al-narrow-resend.ts';
import type { ALDeliverySettlement } from '../../alm/delivery/al-delivery-lifecycle.ts';
import { isALOutsideAudienceNackReason } from '../../alm/delivery/is-al-outside-audience-nack-reason.ts';
import { isALTerminalNackReason } from '../../alm/delivery/is-al-terminal-nack-reason.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundMessageRuntime,
    ALOutboundRepairRequest
} from '../../alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundTransportMessage } from '../../alm/outbound/al-outbound-transport-message.ts';
import type { NarrowResendSetting } from '../../alm/outbound/narrow-resend/narrow-resend-setting.ts';
import { computeALOutboundDefaultExpiresAtMs } from '../../alm/outbound/to-al-outbound-message.ts';
import { LatestRepository } from '../../cache/LatestRepository.ts';
import { RtcReceiptWaits } from './rtc-receipt-waits.ts';

export namespace RtcNarrowResends {
    export interface Dependencies {
        readonly selfPeerId: string;
        readonly clock: ALOutboundMessageRuntime.Clock;
        readonly setting: NarrowResendSetting | undefined;
    }

    export interface ResendInput {
        readonly msg: ALMessage;
        readonly effective: ALQosEffectivePolicy;
        readonly request: ALOutboundRepairRequest;
        /** Whether a recipient may still get a copy. */
        readonly isRecipientAdmitted: (peerId: string) => boolean;
    }

    export interface TrackedPlanInput {
        readonly plan: ALOutboundDispatchPlan<ALOutboundTransportMessage>;
        readonly effective: ALQosEffectivePolicy;
        /** The plan of a new send, from which its recipients' round trips count. */
        readonly isAdmission: boolean;
    }
}

/** An own message that is resent narrowly, until its deadline. */
interface OwnSend {
    readonly expiresAtMs: number;
    readonly resendIds: readonly string[];
    /** Its receipt completed or ran out, or it was cancelled or handed over: no resend follows. */
    readonly ended: boolean;
    /** How long its first receipt window waits, from which the later ones follow; undefined where today's times stay. */
    readonly firstWaitMs: number | undefined;
    readonly misses: number;
    /** Undefined once it was resent, since a confirmation then no longer says which copy it answers (Karn). */
    readonly measured: { readonly sentAtMs: number; readonly peerIds: readonly string[]; } | undefined;
}

/**
 * The sender's side of the narrow resend: whom a receipt's retry names, which message the confirmations of a resend
 * count for, and how long the sender waits before one. A page loaded again has forgotten all three: a confirmation of
 * a resend from before is refused, and the message goes on to its next resend or to the server.
 */
export class RtcNarrowResends {
    readonly #dependencies: RtcNarrowResends.Dependencies;
    readonly #waits: RtcReceiptWaits | undefined;
    /** By the id of the resend. */
    readonly #firstSentIds = new LatestRepository<string, string>();
    /** By the id of the message. */
    readonly #sends = new LatestRepository<string, OwnSend>();

    constructor(dependencies: RtcNarrowResends.Dependencies) {
        this.#dependencies = dependencies;
        this.#waits = dependencies.setting?.wait && new RtcReceiptWaits(dependencies.setting.wait);
    }

    /**
     * The resend of a message whose receipt timed out, or undefined where the same message goes out again: for a receipt
     * of hops, an ordered message, whose position belongs to its whole audience, a granted one, and a live value that a
     * newer one replaces. `none` once the message ended or nobody missing may still get it.
     */
    toResend(input: RtcNarrowResends.ResendInput): ALMessage | 'none' | undefined {
        const { msg, effective, request, isRecipientAdmitted } = input;
        if (request.trigger !== 'ack-timeout' || !this.#isResentNarrowly(msg, effective)) {
            return undefined;
        }
        const send = this.#readSend(msg.id.msgId) ?? toUnmeasuredSend(msg);
        const recipientPeerIds = request.failedPeerIds.filter(isRecipientAdmitted);
        if (send.ended) {
            return 'none';
        }
        if (send.firstWaitMs !== undefined) {
            const waitedMs = send.firstWaitMs * 2 ** send.misses;
            this.#waits?.acceptMiss(recipientPeerIds, waitedMs, this.#dependencies.clock.nowMs());
        }
        const missed = { ...send, misses: send.misses + 1, measured: undefined };
        if (recipientPeerIds.length === 0) {
            this.#setSend(msg.id.msgId, missed);
            return 'none';
        }
        const resend = toALNarrowResendMessage(msg, recipientPeerIds);
        this.#setSend(msg.id.msgId, { ...missed, resendIds: [...send.resendIds, resend.id.msgId] });
        this.#firstSentIds.acceptAt({
            key: resend.id.msgId,
            value: msg.id.msgId,
            nowEpochMs: this.#dependencies.clock.nowMs(),
            expireAtEpochMs: send.expiresAtMs
        });
        return resend;
    }

    /** Lets no resend follow a message that ended, and names those already made, which end with it. */
    endMessage(msgId: string): readonly string[] {
        const send = this.#readSend(msgId);
        if (send === undefined || send.ended) {
            return [];
        }
        this.#setSend(msgId, { ...send, ended: true });
        return send.resendIds;
    }

    /** A resend keeps no receipt of its own; a first send waits as long as its recipients' round trips ask. */
    toTrackedPlan(input: RtcNarrowResends.TrackedPlanInput): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
        const { plan, effective, isAdmission } = input;
        const { msg, ackTracking } = plan;
        if (msg.id.resendsMsgId !== undefined) {
            return { ...plan, ackTracking: undefined };
        }
        if (ackTracking === undefined || !this.#isResentNarrowly(msg, effective)) {
            return plan;
        }
        const nowMs = this.#dependencies.clock.nowMs();
        const known = this.#readSend(msg.id.msgId);
        const send = known ?? {
            ...toUnmeasuredSend(msg),
            firstWaitMs: this.#waits?.readWaitMs(ackTracking.expectedPeerIds, nowMs),
            measured: isAdmission ? { sentAtMs: nowMs, peerIds: [] } : undefined
        };
        if (known === undefined) {
            this.#setSend(msg.id.msgId, send);
        }
        return send.firstWaitMs === undefined
            ? plan
            : { ...plan, ackTracking: { ...ackTracking, timeoutMs: send.firstWaitMs } };
    }

    /** The message whose receipt the recipient's answer to a resend moves; undefined for any other control. */
    readReceiptMsgId(control: ALPeerControlMessage): string | undefined {
        const isReceiptAnswer = control.type === 'ack' ||
            (control.type === 'nack' && (isALOutsideAudienceNackReason(control.payload.reason) ||
                isALTerminalNackReason(control.payload.reason)));
        return isReceiptAnswer
            ? this.#firstSentIds.readAt(
                control.type === 'ack' ? control.payload.ackedMsgId : control.payload.msgId,
                this.#dependencies.clock.nowMs()
            )
            : undefined;
    }

    acceptSettlement(settlement: ALDeliverySettlement): void {
        if (this.#waits === undefined || settlement.kind !== 'acknowledgement') {
            return;
        }
        const send = this.#readSend(settlement.msgId);
        if (send?.measured === undefined) {
            return;
        }
        const { sentAtMs, peerIds } = send.measured;
        const confirmedPeerIds = settlement.confirmedRecipientPeerIds.filter((id) => !peerIds.includes(id));
        for (const peerId of confirmedPeerIds) {
            this.#waits.acceptRoundTrip(peerId, settlement.atMs - sentAtMs, settlement.atMs);
        }
        this.#setSend(settlement.msgId, {
            ...send,
            measured: { sentAtMs, peerIds: [...peerIds, ...confirmedPeerIds] }
        });
    }

    #isResentNarrowly(msg: ALMessage, effective: ALQosEffectivePolicy): boolean {
        return this.#dependencies.setting !== undefined && msg.id.senderId === this.#dependencies.selfPeerId &&
            msg.id.resendsMsgId === undefined && resolveALFrozenMulticastAudience(msg.targets) !== undefined &&
            effective.ack.algo === 'receiver' && effective.supersedence.algo === 'none' &&
            msg.ordering === undefined && !isALMarkedGranted(msg.targets);
    }

    #readSend(msgId: string): OwnSend | undefined {
        return this.#sends.readAt(msgId, this.#dependencies.clock.nowMs());
    }

    #setSend(msgId: string, value: OwnSend): void {
        this.#sends.acceptAt({
            key: msgId,
            value,
            nowEpochMs: this.#dependencies.clock.nowMs(),
            expireAtEpochMs: value.expiresAtMs
        });
    }
}

function toUnmeasuredSend(msg: ALMessage): OwnSend {
    return {
        expiresAtMs: msg.constraints?.expiresAtMs ?? computeALOutboundDefaultExpiresAtMs(msg),
        resendIds: [],
        ended: false,
        firstWaitMs: undefined,
        misses: 0,
        measured: undefined
    };
}
