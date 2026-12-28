import { toALAckMessages } from '../../../al-contracts/al-ack-bundle.ts';
import { AL_MESSAGE_ENVELOPE_VERSION, type ALMessage } from '../../../al-contracts/al-contract.ts';
import {
    newALAckControlMessage,
    type ALAckPayload,
    type ALAckStatus,
    type ALPendingAckSnapshot
} from '../../../al-contracts/al-control.ts';
import type { ALReceiptControl } from '../../../al-contracts/receipt-proof/al-receipt-proof.ts';
import type { NormalizedALRuntimeStoreRetentionConfig } from '../../ALStoreRetention.ts';
import { resolveExpireAtTimestampWithFallback } from '../../ALStoreRetention.ts';
import type { ALInboundMessageOwner } from '../al-inbound-admission-store.ts';
import { toALDeliveryCarrier } from '../al-inbound-source-validation.ts';
import {
    computeALInboundWorkEntry,
    toALInboundEffectId,
    type ALInboundDurableEffectWrite
} from '../al-inbound-work-entry.ts';
import { isALInboundRelayRecipientReceipt } from '../receipt-proof/is-al-inbound-recipient-receipt.ts';
import {
    toALForwardedReceiptControlMessage,
    type ALForwardedReceiptControlHop
} from './to-al-forwarded-receipt-control-message.ts';

/** The relay a child's control reached, and the message it is about: whom its upward controls name. */
export interface ALInboundUpwardControlContext {
    readonly namespace: string;
    readonly msgId: string;
    /** The message-owner row: the origin is its sender, never what a child control claimed. */
    readonly owner: ALInboundMessageOwner;
    /** This relay: the peer the child's control was addressed to. */
    readonly relayPeerId: string;
    /** The parent the controls go to, how long they live, and whom the origin counts: a row's, or a row-less forward's. */
    readonly pending: Pick<ALPendingAckSnapshot, 'toPeerId' | 'expireAtTimestamp' | 'upwardAudiencePeerIds'>;
    readonly nowMs: number;
    readonly controlMsgId: string;
    /** The trace of the control being relayed, which names the controlled message's trace. */
    readonly traceId: string;
}

/** What a relay sends toward the origin: its own ACK, or a child's control it forwards readdressed. */
export type ALInboundUpwardControl =
    | Readonly<{ kind: 'own-ack'; status: ALAckStatus; }>
    | Readonly<{ kind: 'forwarded'; control: ALReceiptControl; }>
    /** The ACKs of one child's control, in one message; one or more. */
    | Readonly<{ kind: 'forwarded-acks'; acks: readonly ALAckPayload[]; }>;

/** The relay sends each control to its row's parent, over the carrier the message arrived on (D40). */
export function toALInboundUpwardControlWork(
    context: ALInboundUpwardControlContext,
    controls: readonly ALInboundUpwardControl[],
    retention: NormalizedALRuntimeStoreRetentionConfig
): readonly ALInboundDurableEffectWrite[] {
    const carrier = toALDeliveryCarrier(context.owner.source);
    return controls.flatMap((control, index) =>
        toUpwardControlMessages(context, control, `${context.controlMsgId}:${index}`).map((msg) =>
            computeALInboundWorkEntry({
                namespace: context.namespace,
                observedAtMs: context.nowMs,
                effectId: toALInboundEffectId([control.kind, context.msgId, context.pending.toPeerId, msg.id.msgId]),
                expireAtTimestamp: resolveExpireAtTimestampWithFallback(
                    context.pending.expireAtTimestamp,
                    retention.durableEffectTtlMs,
                    context.nowMs
                ),
                carrier,
                payload: { kind: 'send-control', msg },
                signsForRecipient: isALInboundRelayRecipientReceipt({
                    controlKind: control.kind,
                    carrier,
                    relayPeerId: context.relayPeerId,
                    upwardAudiencePeerIds: context.pending.upwardAudiencePeerIds
                })
            })
        )
    );
}

/** One message for each control; ACKs of one child's control share one, or a few where one would pass a limit. */
function toUpwardControlMessages(
    context: ALInboundUpwardControlContext,
    control: ALInboundUpwardControl,
    controlMsgId: string
): readonly ALMessage[] {
    const { relayPeerId, nowMs, pending: { toPeerId } } = context;
    const hop = { fromPeerId: relayPeerId, toPeerId, carrier: toALDeliveryCarrier(context.owner.source) };
    const id = {
        v: AL_MESSAGE_ENVELOPE_VERSION,
        msgId: controlMsgId,
        senderId: relayPeerId,
        ts: nowMs,
        traceId: context.traceId
    };
    switch (control.kind) {
        case 'forwarded':
            return [toALForwardedReceiptControlMessage(id, control.control, hop)];
        case 'forwarded-acks':
            return toALForwardedAcks(id, control.acks, hop);
        case 'own-ack':
            return [newALAckControlMessage(id, {
                ...hop,
                observedAtEpochMs: nowMs,
                ackedMsgId: context.msgId,
                originPeerId: context.owner.senderId,
                logicalRecipientPeerId: relayPeerId,
                status: control.status,
                proof: null
            })];
    }
}

/** The recipients' ACKs in a new envelope. A bundle exists over RTC alone, so another carrier gets one message each. */
function toALForwardedAcks(
    id: ALMessage['id'],
    acks: readonly ALAckPayload[],
    hop: ALForwardedReceiptControlHop
): readonly ALMessage[] {
    const forwarded = acks.map((ack) => ({ ...ack, ...hop }));
    return hop.carrier === 'rtc' || forwarded.length === 1
        ? toALAckMessages({ id, acks: forwarded })
        : forwarded.map((ack, index) => newALAckControlMessage({ ...id, msgId: `${id.msgId}:${index}` }, ack));
}
