import { AL_MESSAGE_RESOURCE_LIMITS } from '../../../al-contracts/al-message-resource-limits.ts';
import { resolveALMessageExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { resolveExpireAtTimestampWithFallback } from '../../ALStoreRetention.ts';
import type { ALInboundAdmissionMutation, ALInboundMessageReadDto } from '../al-inbound-admission-store.ts';
import { toALInboundAckEffect, type ALInboundEffectIntent } from '../al-inbound-effect-intent.ts';
import type { ALInboundOrderedDeliverySnapshot } from '../al-inbound-ordering-validation.ts';
import { toALDeliveryCarrier } from '../al-inbound-source-validation.ts';
import { AL_INBOUND_WORK_LEASE_MS, toALInboundEffectId } from '../al-inbound-work-entry.ts';

/** The copy an arrival brought: the peer it acknowledges to, and the instant the slot may not outlive. */
export interface ALInboundRecordedCopy {
    readonly ackToPeerId: string | null;
    readonly retainUntilMs: number;
}

/**
 * The slot write that records the copy `read` brought on `slot`: its carrier and acknowledging peer appended, kept as
 * long as `computeALInboundSlotExpiryMs` says. The first copy records the slot's own carrier.
 */
export function toALInboundRecordedCopyMutation(
    read: Pick<ALInboundMessageReadDto, 'source' | 'retention' | 'nowMs' | 'orderingObserver'>,
    slot: ALInboundOrderedDeliverySnapshot,
    copy: ALInboundRecordedCopy
): ALInboundAdmissionMutation {
    const recorded = { carrier: toALDeliveryCarrier(read.source), ackToPeerId: copy.ackToPeerId };
    return {
        kind: 'set-buffered',
        snapshot: { ...slot, copyCarriers: [...slot.copyCarriers, recorded] },
        expireAtTimestamp: computeALInboundSlotExpiryMs(read, slot, copy.retainUntilMs)
    };
}

/**
 * How long a slot write keeps `slot`: a slot a delivery row owns keeps the end that row's bundle set; any other while
 * its message lives, never past `retainUntilMs`. A session keeps a held slot one claim longer, as the row that will
 * deliver it (`toALSessionDeliveryWork`): the admission that stores the copy writes that end on its slot and its owner
 * row, so the release that later claims it finds both kept as long as the claim.
 */
export function computeALInboundSlotExpiryMs(
    read: Pick<ALInboundMessageReadDto, 'retention' | 'nowMs' | 'orderingObserver'>,
    slot: Pick<ALInboundOrderedDeliverySnapshot, 'msg' | 'plan' | 'delivery'>,
    retainUntilMs: number
): number {
    if (slot.delivery !== undefined) {
        return slot.delivery.untilMs;
    }
    const messageEndMs = resolveExpireAtTimestampWithFallback(
        resolveALMessageExpireAtMs(slot.msg, slot.plan.effective),
        read.retention.bufferedMessageTtlMs,
        read.nowMs
    );
    const claimMs = read.orderingObserver === 'addressed' ? AL_INBOUND_WORK_LEASE_MS : 0;
    return Math.min(messageEndMs + claimMs, retainUntilMs);
}

/**
 * The message is still held: the track holds its sequence buffered behind a gap, or the gap closed and the slot that
 * held it is stored until its release's completion; a copy after the release's commit waits for a retry.
 */
export function isALInboundHeldMessage(read: ALInboundMessageReadDto): boolean {
    const seq = read.msg.ordering?.seq;
    return seq !== undefined && (
        read.orderingSnapshot?.bufferedSeqs.includes(seq) === true ||
        read.bufferedSnapshots.some((slot) => slot.seq === seq && slot.plan.localDelivery.deferred)
    );
}

/**
 * A copy of a held message from a carrier and peer pair its slot does not record yet adds that pair, so the release
 * answers it too: the sender handed the message over and holds its receipt on that carrier now, or a reshape gave this
 * peer a new parent that holds its own. A slot already at the bound its decoder reads records no more.
 */
export function toALInboundCopyCarrierMutations(
    read: ALInboundMessageReadDto,
    toPeerId: string
): readonly ALInboundAdmissionMutation[] {
    const carrier = toALDeliveryCarrier(read.source);
    const slot = read.bufferedSnapshots.find((snapshot) => snapshot.seq === read.msg.ordering?.seq);
    if (
        slot === undefined ||
        slot.copyCarriers.length >= AL_MESSAGE_RESOURCE_LIMITS.collectionEntries ||
        slot.copyCarriers.some((copy) => copy.carrier === carrier && copy.ackToPeerId === toPeerId)
    ) {
        return [];
    }
    const { ownerRetainUntilMs, ...snapshot } = slot;
    return [
        toALInboundRecordedCopyMutation(read, snapshot, { ackToPeerId: toPeerId, retainUntilMs: ownerRetainUntilMs })
    ];
}

/**
 * The release's `delivered` to every other pair that brought a copy while the message waited, each once: a sender that
 * handed the message over, or a parent a reshape gave this peer, holds its receipt there, and that copy drew no answer
 * while the message was held. The release's own acknowledgement answers one pair, on the slot's own carrier: the relay
 * row's parent, which a copy may have changed while the message waited, or with no row the slot's own pair, first.
 */
export function toALInboundCopyCarrierReleaseAcks(
    snapshot: ALInboundOrderedDeliverySnapshot,
    rowParentPeerId: string | undefined
): readonly ALInboundEffectIntent[] {
    const { msg, plan } = snapshot;
    if (plan.ack.algo === 'none') {
        return [];
    }
    const own = snapshot.copyCarriers[0];
    const answeredPeerId = rowParentPeerId ?? own?.ackToPeerId;
    return snapshot.copyCarriers.flatMap((copy) => {
        if (copy.ackToPeerId === null || (copy.ackToPeerId === answeredPeerId && copy.carrier === own?.carrier)) {
            return [];
        }
        const ack = toALInboundAckEffect({
            toPeerId: copy.ackToPeerId,
            ackedMsgId: msg.id.msgId,
            originPeerId: msg.id.senderId,
            expireAtTimestamp: resolveALMessageExpireAtMs(msg, plan.effective),
            carrier: copy.carrier,
            status: 'delivered'
        });
        return [{
            ...ack,
            effectId: toALInboundEffectId(['ack', msg.id.msgId, copy.ackToPeerId, 'delivered', copy.carrier])
        }];
    });
}
