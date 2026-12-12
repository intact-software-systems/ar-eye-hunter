import { describe, expect, it } from 'vitest';

import { newALRoute, newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALNackReason } from '@shared/al-contracts/al-control.ts';
import { planALMessageHandling, type ALInboundNackPlanReason } from '@shared/al-contracts/al-policy.ts';
import type { ALSeqRange } from '@shared/al-contracts/al-runtime.ts';
import { toALInboundNegativeControlEffects } from '@shared/alm/inbound/al-inbound-effect-intent.ts';

/**
 * Every plan reason the inbound path can emit, with the NACK reason it goes out as. A new plan reason fails to
 * compile here until it is mapped, so no reason can silently leave as `stale` and end a receipt.
 */
const NACK_REASON_BY_PLAN_REASON = {
    'resync-required': 'resync-required',
    gap: 'gap',
    expired: 'expired',
    overloaded: 'overloaded',
    'held-by-other': 'held-by-other',
    'not-yet-in-sync': 'not-yet-in-sync',
    'membership-fenced': 'membership-fenced',
    unauthorized: 'unauthorized',
    'not-subscribed': 'not-subscribed',
    'before-entry': 'before-entry'
} satisfies Record<ALInboundNackPlanReason, ALNackReason>;

/** A range the arrival reports as its own. */
const REPORTED: readonly ALSeqRange[] = [{ from: 1, to: 1 }];

const message = newALUnicastMessage({
    createdAtEpochMs: Date.now(),
    senderId: 'origin',
    route: newALRoute('app.topic', 'context', 'resource'),
    toPeerId: 'self',
    typeId: 'app.v1',
    resource: {}
});

function toNackReasons(reason: ALInboundNackPlanReason): readonly ALNackReason[] {
    const planned = planALMessageHandling(message, { nowMs: message.id.ts, selfPeerId: 'self', fromPeerId: 'origin' });
    const plan = { ...planned, nack: { enabled: true, toPeerId: 'origin', reason, missingRanges: [] } };
    return toALInboundNegativeControlEffects({ msg: message, plan, carrier: 'rtc', fromPeerId: 'origin' }, REPORTED)
        .flatMap((effect) => effect.payload.kind === 'send-nack' ? [effect.payload.reason] : []);
}

/** The effect kinds a NACK plan sends for a frame the receiver holds below its track position, with repair asked for. */
function toEffectKindsBelowPosition(
    reason: ALInboundNackPlanReason,
    reportedRanges: readonly ALSeqRange[]
): readonly string[] {
    const planned = planALMessageHandling(message, { nowMs: message.id.ts, selfPeerId: 'self', fromPeerId: 'origin' });
    const plan = {
        ...planned,
        nack: { enabled: true, toPeerId: 'origin', reason, missingRanges: [] },
        repair: { enabled: true, algo: 'retransmit' as const },
        orderingRuntime: { status: 'stale' as const, trackKey: 'track', seq: 2, missingRanges: [], releasableSeqs: [] }
    };
    return toALInboundNegativeControlEffects({ msg: message, plan, carrier: 'rtc', fromPeerId: 'origin' }, reportedRanges)
        .map((effect) => effect.payload.kind);
}

describe('inbound NACK effects', () => {
    it.each(Object.entries(NACK_REASON_BY_PLAN_REASON))(
        'sends a plan reason %s as the NACK reason %s',
        (planReason, nackReason) => {
            expect(toNackReasons(planReason as ALInboundNackPlanReason)).toEqual([nackReason]);
        }
    );

    it('sends a before-entry NACK alone: it places the receiver outside the audience and asks for no repair', () => {
        expect(toEffectKindsBelowPosition('expired', REPORTED)).toEqual(['send-nack', 'send-repair']);
        expect(toEffectKindsBelowPosition('before-entry', REPORTED)).toEqual(['send-nack']);
    });

    // A gap NACK is the gap's one report (D1101): a repair request beside it would fold into the same repair.
    it('sends a gap NACK alone, and only when the arrival reports its gap', () => {
        expect(toEffectKindsBelowPosition('gap', REPORTED)).toEqual(['send-nack']);
        expect(toEffectKindsBelowPosition('gap', [])).toEqual([]);
    });

    it('sends no NACK for an enabled plan that names no reason', () => {
        const planned = planALMessageHandling(message, {
            nowMs: message.id.ts,
            selfPeerId: 'self',
            fromPeerId: 'origin'
        });
        const plan = { ...planned, nack: { enabled: true, toPeerId: 'origin', missingRanges: [] } };

        expect(toALInboundNegativeControlEffects({ msg: message, plan, carrier: 'rtc', fromPeerId: 'origin' }, REPORTED))
            .toEqual([]);
    });
});
