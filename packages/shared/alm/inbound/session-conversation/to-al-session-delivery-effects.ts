import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import type { ALInboundAdmissionMutation, ALInboundDurableEffect } from '../al-inbound-admission-store.ts';
import type { ALInboundOrderedDeliverySnapshot } from '../al-inbound-ordering-validation.ts';
import { toALSessionDeliveryWork, type ALInboundDurableEffectWrite } from '../al-inbound-work-entry.ts';

export interface ToALSessionDeliveryEffectsInput {
    readonly orderingObserver: ALOrderingObserver;
    readonly namespace: string;
    /** The slots the bundle's read observed. */
    readonly readSnapshots: readonly ALInboundOrderedDeliverySnapshot[];
    readonly mutations: readonly ALInboundAdmissionMutation[];
}

/**
 * At a session, each delivery row that owns a slot outlives its copy by one claim; elsewhere every row is as computed.
 */
export function toALSessionDeliveryEffects(
    input: ToALSessionDeliveryEffectsInput,
    effects: readonly ALInboundDurableEffectWrite[]
): readonly ALInboundDurableEffectWrite[] {
    if (input.orderingObserver !== 'addressed') {
        return effects;
    }
    const snapshots = [
        ...input.readSnapshots,
        ...input.mutations.flatMap((mutation) => mutation.kind === 'set-buffered' ? [mutation.snapshot] : [])
    ];
    return effects.map((effect) => {
        const payload = effect.payload;
        const ownsSlot = (payload.kind === 'dispatch-local' || payload.kind === 'release-buffered') &&
            snapshots.some((snapshot) => ownsALInboundDeliverySlot(payload, snapshot));
        return ownsSlot ? toALSessionDeliveryWork(effect, input.namespace) : effect;
    });
}

export function ownsALInboundDeliverySlot(
    payload: Extract<ALInboundDurableEffect, { readonly kind: 'dispatch-local' | 'release-buffered'; }>,
    snapshot: ALInboundOrderedDeliverySnapshot
): boolean {
    return payload.kind === 'release-buffered'
        ? snapshot.trackKey === payload.trackKey && snapshot.seq === payload.seq
        : snapshot.msg.id.msgId === payload.message.msgId && snapshot.msg.id.senderId === payload.message.senderId;
}
