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
        readonly presentPeerIds: readonly string[];
        /** The plan of a new send, from which its recipients' round trips count. */
        readonly isAdmission: boolean;
    }
}

/** An own send whose recipients' round trips its first confirmations measure; no longer once it was resent (Karn). */
interface MeasuredSend {
    readonly sentAtMs: number;
    readonly waitMs: number;
    readonly measuredPeerIds: readonly string[] | undefined;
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
    readonly #resendIds = new LatestRepository<string, readonly string[]>();
    readonly #measuredSends = new LatestRepository<string, MeasuredSend>();

    constructor(dependencies: RtcNarrowResends.Dependencies) {
        this.#dependencies = dependencies;
        this.#waits = dependencies.setting?.wait && new RtcReceiptWaits(dependencies.setting.wait);
    }

    /**
     * The resend of a message whose receipt timed out, or undefined where the same message goes out again: for a receipt
     * of hops, an ordered message, whose position belongs to its whole audience, a granted one, and a live value that a
     * newer one replaces. `none` once nobody missing may still get it.
     */
    toResend(input: RtcNarrowResends.ResendInput): ALMessage | 'none' | undefined {
        const { msg, effective, request, isRecipientAdmitted } = input;
        if (request.trigger !== 'ack-timeout' || !this.#isResentNarrowly(msg, effective)) {
            return undefined;
        }
        const recipientPeerIds = request.failedPeerIds.filter(isRecipientAdmitted);
        this.#acceptMiss(msg, recipientPeerIds);
        if (recipientPeerIds.length === 0) {
            return 'none';
        }
        const resend = toALNarrowResendMessage(msg, recipientPeerIds);
        const resendIds = [...this.takeResendIds(msg.id.msgId), resend.id.msgId];
        this.#firstSentIds.acceptAt({ key: resend.id.msgId, value: msg.id.msgId, ...this.#toLifetime(msg) });
        this.#resendIds.acceptAt({ key: msg.id.msgId, value: resendIds, ...this.#toLifetime(msg) });
        return resend;
    }

    /** The resends that end with a message that is cancelled or handed over. */
    takeResendIds(msgId: string): readonly string[] {
        return this.#resendIds.take(msgId) ?? [];
    }

    /** A resend keeps no receipt of its own; a first send waits as long as its recipients' round trips ask. */
    toTrackedPlan(input: RtcNarrowResends.TrackedPlanInput): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
        const { plan, effective, presentPeerIds, isAdmission } = input;
        const { msg, ackTracking } = plan;
        if (msg.id.resendsMsgId !== undefined) {
            return { ...plan, ackTracking: undefined };
        }
        if (this.#waits === undefined || ackTracking === undefined || !this.#isResentNarrowly(msg, effective)) {
            return plan;
        }
        this.#waits.keepOnly(new Set(presentPeerIds));
        const sent = this.#measuredSends.readAt(msg.id.msgId, this.#dependencies.clock.nowMs());
        const waitMs = sent?.waitMs ?? this.#waits.readWaitMs(ackTracking.expectedPeerIds);
        if (sent === undefined && isAdmission) {
            this.#setMeasured(msg, { sentAtMs: this.#dependencies.clock.nowMs(), waitMs, measuredPeerIds: [] });
        }
        return { ...plan, ackTracking: { ...ackTracking, timeoutMs: waitMs } };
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
        const sent = this.#measuredSends.readAt(settlement.msgId, this.#dependencies.clock.nowMs());
        if (sent?.measuredPeerIds === undefined) {
            return;
        }
        const { sentAtMs, measuredPeerIds } = sent;
        const confirmedPeerIds = settlement.confirmedRecipientPeerIds.filter((id) => !measuredPeerIds.includes(id));
        for (const peerId of confirmedPeerIds) {
            this.#waits.acceptRoundTrip(peerId, settlement.atMs - sentAtMs);
        }
        this.#measuredSends.updateIfPresent(settlement.msgId, (measured) => ({
            ...measured,
            measuredPeerIds: [...measuredPeerIds, ...confirmedPeerIds]
        }));
    }

    #isResentNarrowly(msg: ALMessage, effective: ALQosEffectivePolicy): boolean {
        return this.#dependencies.setting !== undefined && msg.id.senderId === this.#dependencies.selfPeerId &&
            msg.id.resendsMsgId === undefined && resolveALFrozenMulticastAudience(msg.targets) !== undefined &&
            effective.ack.algo === 'receiver' && effective.supersedence.algo === 'none' &&
            msg.ordering === undefined && !isALMarkedGranted(msg.targets);
    }

    #acceptMiss(msg: ALMessage, missingPeerIds: readonly string[]): void {
        const sent = this.#measuredSends.readAt(msg.id.msgId, this.#dependencies.clock.nowMs());
        if (sent !== undefined) {
            this.#waits?.acceptMiss(missingPeerIds, sent.waitMs);
            this.#setMeasured(msg, { ...sent, waitMs: 2 * sent.waitMs, measuredPeerIds: undefined });
        }
    }

    #setMeasured(msg: ALMessage, value: MeasuredSend): void {
        this.#measuredSends.acceptAt({ key: msg.id.msgId, value, ...this.#toLifetime(msg) });
    }

    #toLifetime(msg: ALMessage): { readonly nowEpochMs: number; readonly expireAtEpochMs: number; } {
        return {
            nowEpochMs: this.#dependencies.clock.nowMs(),
            expireAtEpochMs: msg.constraints?.expiresAtMs ?? computeALOutboundDefaultExpiresAtMs(msg)
        };
    }
}
