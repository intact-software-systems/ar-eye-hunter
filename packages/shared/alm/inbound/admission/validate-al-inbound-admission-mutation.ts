import type { ALOrderingTrackSnapshot } from '../../../al-contracts/al-runtime.ts';
import { decodeALAdmissionControlValue } from '../../al-admission-value-validation.ts';
import type {
    ALInboundAdmissionMutation,
    ALInboundCommitBundle
} from '../al-inbound-admission-store.ts';
import { decodeALInboundDeliveryProgress } from '../al-inbound-ordering-validation.ts';
import { decodeALInboundControlOwnerIndex, decodeALInboundSource } from '../al-inbound-source-validation.ts';
import { toALSessionNotices } from '../session-conversation/al-session-conversation.ts';
import {
    computeALInboundWitnessedCompletedThrough,
    isALInboundDeliveryReaching
} from './al-inbound-delivery-progress.ts';

/**
 * How a bundle may move its track's delivery progress. `witnessed`: as an admission or a delivery does, only past the
 * copies it witnessed. `passed`: as a session's look does once it told its app it skipped sequences no copy of which is
 * ever witnessed: to the last notice it removes, never back.
 */
export type ALInboundProgressMoves = 'witnessed' | 'passed';

/** Every reason one mutation may not be committed, in the order the bundle rejects them. */
export function validateALInboundAdmissionMutation(
    mutation: ALInboundAdmissionMutation,
    bundle: ALInboundCommitBundle,
    progressMoves: ALInboundProgressMoves
): readonly string[] {
    const issues: string[] = [];
    if (!matchesOriginalObservation(mutation, bundle, progressMoves)) {
        issues.push('Inbound admission candidate writes outside its original observations');
    }
    if ('expireAtTimestamp' in mutation && !Number.isSafeInteger(mutation.expireAtTimestamp)) {
        issues.push('Inbound admission candidate has an invalid persistence expiry');
    }
    if (mutation.kind === 'set-delivery-progress') {
        try {
            decodeALInboundDeliveryProgress(mutation.value);
        }
        catch {
            issues.push('Inbound admission candidate has invalid delivery progress');
        }
    }
    if (mutation.kind === 'set-buffered' && !isALInboundDeliveryReaching(mutation.snapshot, mutation.snapshot.seq)) {
        issues.push('Inbound admission candidate has a buffered slot whose completion reaches below its own sequence');
    }
    if (mutation.kind === 'set-msg-owner') {
        try {
            decodeALInboundSource(mutation.value.source);
        }
        catch {
            issues.push('Inbound admission candidate has invalid message provenance');
        }
    }
    // Readers clamp a buffered slot against the retention the row itself states, so the two must agree.
    if (mutation.kind === 'set-inbound-message' && mutation.value.retainUntilMs !== mutation.expireAtTimestamp) {
        issues.push('Inbound admission candidate retains its canonical message for an undeclared lifetime');
    }
    if (
        mutation.kind === 'set-control-acks' || mutation.kind === 'set-control-nacks' ||
        mutation.kind === 'set-control-pending'
    ) {
        try {
            decodeALAdmissionControlValue(mutation.value, mutation.msgId, mutation.value.kind);
        }
        catch {
            issues.push('Inbound admission candidate has an invalid control value');
        }
    }
    if (mutation.kind === 'set-control-owners') {
        try {
            if (bundle.observations.controlOwners !== undefined) {
                decodeALInboundControlOwnerIndex(bundle.observations.controlOwners);
            }
            decodeALInboundControlOwnerIndex(mutation.value);
        }
        catch {
            issues.push('Inbound admission candidate has an invalid control owner index');
        }
    }
    return issues;
}

function matchesOriginalObservation(
    mutation: ALInboundAdmissionMutation,
    bundle: ALInboundCommitBundle,
    progressMoves: ALInboundProgressMoves
): boolean {
    const observed = bundle.observations;
    switch (mutation.kind) {
        case 'set-msg-owner':
        case 'set-inbound-message':
            return mutation.value.msgId === observed.msgId && mutation.value.senderId === observed.senderId;
        case 'set-control-acks':
        case 'set-control-nacks':
        case 'set-control-pending':
        case 'mark-terminal-volatile-msg-owner':
            return mutation.msgId === observed.msgId && mutation.senderId === observed.senderId;
        case 'set-control-owners':
            return mutation.msgId === observed.msgId;
        // An admission marks the owner row of the held message its newer message of the key replaces, whose slot on
        // the observed track it deletes.
        case 'mark-msg-owner-undelivered':
            return mutation.senderId === observed.senderId && isObservedSlotDeleted(mutation.msgId, bundle);
        case 'set-dedup':
            return mutation.dedupKey === observed.dedup?.key;
        case 'set-claim':
            return mutation.claimKey === observed.claim?.key;
        case 'set-ordering':
            return mutation.trackKey === observed.ordering?.trackKey;
        case 'set-supersedence-latest':
            return mutation.senderId === observed.senderId && mutation.supersedenceKey === observed.supersedence.key;
        case 'set-supersedence-replacement':
            return mutation.senderId === observed.senderId && mutation.value.byMsgId === observed.msgId &&
                observed.supersedence.key !== undefined;
        case 'set-delivery-progress':
            return mutation.trackKey === observed.deliveryProgress?.trackKey &&
                mutation.value.expireAtTimestamp >= (observed.deliveryProgress.value?.expireAtTimestamp ?? 0) &&
                isObservedProgressStep(mutation.value.completedThrough, bundle, progressMoves);
        case 'set-buffered':
        case 'delete-buffered': {
            const position = mutation.kind === 'set-buffered' ? mutation.snapshot : mutation;
            return observed.ordering?.trackKey === position.trackKey ||
                (observed.buffered?.trackKey === position.trackKey && observed.buffered.seq === position.seq);
        }
    }
}

/** Whether the bundle deletes the slot the observed track held for `msgId`. */
function isObservedSlotDeleted(msgId: string, bundle: ALInboundCommitBundle): boolean {
    const track = bundle.observations.ordering;
    return track !== undefined && track.buffered.some((slot) =>
        slot.msg.id.msgId === msgId &&
        bundle.mutations.some((candidate) =>
            candidate.kind === 'delete-buffered' && candidate.trackKey === track.trackKey && candidate.seq === slot.seq
        )
    );
}

/**
 * A look's progress move: forward, to no further than the position, never past a released copy whose delivery is still
 * owed, which completes the progress itself, and never past a notice the record keeps: what it passes was told.
 */
function isPassedProgressStep(
    completedThrough: number,
    observed: ALInboundCommitBundle['observations'],
    written: ALOrderingTrackSnapshot
): boolean {
    const observedCompletedThrough = observed.deliveryProgress?.value?.completedThrough ?? 0;
    const owedSeqs = (observed.ordering?.buffered ?? []).flatMap((slot) =>
        slot.delivery !== undefined && slot.seq > observedCompletedThrough ? [slot.seq] : []
    );
    const keptNotice = toALSessionNotices(written).find((notice) => notice.fromSeq <= completedThrough);
    return observedCompletedThrough < completedThrough && completedThrough <= written.lastContiguousSeq &&
        completedThrough < Math.min(Number.POSITIVE_INFINITY, ...owedSeqs) && keptNotice === undefined;
}

/** The progress a bundle retains as it stands, or moves as `progressMoves` lets it past the position it observed. */
function isObservedProgressStep(
    completedThrough: number,
    bundle: ALInboundCommitBundle,
    progressMoves: ALInboundProgressMoves
): boolean {
    const observed = bundle.observations;
    const observedCompletedThrough = observed.deliveryProgress?.value?.completedThrough ?? 0;
    if (observed.ordering === undefined || observed.deliveryProgress?.trackKey !== observed.ordering.trackKey) {
        return false;
    }
    if (completedThrough === observedCompletedThrough) {
        return true;
    }
    const movedPosition = bundle.mutations.find((candidate) => candidate.kind === 'set-ordering')?.snapshot;
    if (movedPosition === undefined) {
        return false;
    }
    if (progressMoves === 'passed') {
        return isPassedProgressStep(completedThrough, observed, movedPosition);
    }
    // Of the admissions that move a track, only a witness retains no slot for its copy.
    const witnessed = !bundle.mutations.some((candidate) => candidate.kind === 'set-buffered');
    return witnessed && completedThrough === computeALInboundWitnessedCompletedThrough({
                completedThrough: observedCompletedThrough,
                previousPosition: observed.ordering.snapshot?.lastContiguousSeq ?? 0,
                witnessedPosition: movedPosition.lastContiguousSeq
            });
}
