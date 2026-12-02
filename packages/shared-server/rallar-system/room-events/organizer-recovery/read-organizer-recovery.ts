import { eventRecoveryPriority } from '@shared/api/room-events/event-recovery-priority.ts';
import type { EventOrganizerRecovery } from '@shared/api/room-events/event-organizer-recovery.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import { readEventOrganizerPresence, type RecoveryRead } from './read-event-organizer-presence.ts';

export interface OrganizerRecoveryObservation {
    readonly loss: EventOrganizerRecovery.Loss | null;
    readonly claim: string | null;
    readonly nextWake: number | null;
    readonly fences: readonly RuntimeStateGuardedBatchEffect[];
}

export async function readOrganizerRecovery(input: RecoveryRead): Promise<OrganizerRecoveryObservation> {
    const { event, policy, actor, now } = input;
    const { presence, fences } = await readEventOrganizerPresence(input);
    const organizer = presence.get(event.organizerId)!;
    if (organizer.live.size) return { loss: null, claim: null, nextWake: Math.max(...organizer.live.values()), fences };

    const absentSince = Math.max(organizer.endedAt, policy.loss?.absentSince ?? event.createdAt);
    const lossId = policy.loss && (organizer.lastGeneration === '' || organizer.endedAt < policy.loss.absentSince) ? policy.loss.lossId :
        computeSha256CanonicalJson({ organizer: event.organizerId, policyRevision: policy.policyRevision, absentSince, generation: organizer.lastGeneration });
    const previous = policy.loss?.lossId === lossId ? policy.loss : null;
    const replacement = policy.replacementId ? presence.get(policy.replacementId) : undefined;
    const deputy = policy.deputyId ? presence.get(policy.deputyId) : undefined;
    const priority = eventRecoveryPriority({ ...policy, absentSince, opened: previous?.opened ?? null, nextTierAt: previous?.nextTierAt ?? null },
        { replacement: Boolean(replacement?.live.size), deputy: Boolean(deputy?.live.size) }, now);
    const eligibleSessions: string[] = [];
    let nextWake = priority.nextTierAt;
    let claim: string | null = null;
    for (const [principalId, staff] of presence) {
        const eligible = priority.opened && (priority.opened === 'staff' || principalId === policy.replacementId ||
            (priority.opened === 'deputy' && principalId === policy.deputyId));
        if (!eligible) continue;
        for (const [sessionId, end] of staff.live) {
            eligibleSessions.push(sessionId);
            nextWake = Math.min(nextWake ?? end, end);
            if (actor?.principalId === principalId && actor.sessionId === sessionId) claim = lossId;
        }
    }
    // A device can leave while another session of the same account remains eligible.
    const eligibleDigest = computeSha256CanonicalJson(eligibleSessions.sort());
    return { loss: { ...priority, absentSince, lossId, eligibleDigest }, claim, fences, nextWake };
}
