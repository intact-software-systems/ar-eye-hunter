import type { GroupSessionChange } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { RuntimeStateWriteConflictError } from '../../../../runtime-state/optimistic-runtime-state-write.ts';
import { lobbyCommitmentKey } from '../../lobby/group-lobby-storage.ts';
import { denyGroupPolicy, GroupPolicyDeniedError } from '../../policy/group-policy-result.ts';
import type { SessionWaiter } from '../reservations/group-session-waitlist.ts';
import {
    changeStandbyCommitment,
    STANDBY_COMMITMENTS_NAMESPACE,
    standbyPlace,
    type StandbySlot
} from './standby-commitments.ts';

interface StandbySlotEffectsInput {
    readonly target: GroupRef;
    readonly before: readonly SessionWaiter[];
    readonly after: readonly SessionWaiter[];
    readonly slots: readonly StandbySlot[];
    readonly actor: string | null;
    readonly reviewed: Pick<GroupSessionChange, 'previousStandbyRoom' | 'previousSeatRoom'>;
    readonly releasingPrincipalId?: string;
}

export function computeStandbySlotEffects(
    { target, before, after, slots, actor, reviewed, releasingPrincipalId }: StandbySlotEffectsInput
): RuntimeStateGuardedBatchEffect[] {
    const effects: RuntimeStateGuardedBatchEffect[] = [];
    const old = new Map(before.map((row) => [row.principalId, standbyPlace(row)]));
    const next = new Map(after.map((row) => [row.principalId, standbyPlace(row)]));
    for (const principalId of new Set([...old.keys(), ...next.keys()])) {
        if (principalId === releasingPrincipalId) {
            continue;
        }
        const place = next.get(principalId) ?? null;
        if (place === (old.get(principalId) ?? null)) {
            continue;
        }
        const slot = slots.find((row) => row.principalId === principalId);
        if (!slot) {
            throw new RuntimeStateWriteConflictError();
        }
        const previous = slot.stored?.value ?? { queue: null, seat: null };
        const review = principalId === actor ? reviewed : {};
        // An ordinary managed seat has a separate guarded lobby commitment.
        const result = changeStandbyCommitment({
            previous,
            target,
            place,
            reviewed: place === 'seat' && !previous.seat
                ? { previousStandbyRoom: review.previousStandbyRoom }
                : review
        });
        if (!result) {
            throw new GroupPolicyDeniedError(
                denyGroupPolicy(
                    'group-policy-denied',
                    'The prior place has changed. Review the current room before switching.'
                )
            );
        }
        const key = lobbyCommitmentKey(target, principalId);
        const identity = { namespace: STANDBY_COMMITMENTS_NAMESPACE, key, effectId: 'standby-slot:' + principalId };
        if (!result.queue && !result.seat) {
            if (slot.stored) {
                effects.push({ ...identity, operation: 'delete', expectedRevision: slot.stored.entry.revision });
            }
        }
        else {
            effects.push({
                ...identity,
                value: JSON.stringify({ ...result, principalId }),
                expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP,
                ...(slot.stored
                    ? {
                        operation: 'update-exact',
                        expectedRevision: slot.stored.entry.revision,
                        expectedValue: slot.stored.entry.value
                    }
                    : { operation: 'insert' })
            });
        }
    }
    return effects;
}
