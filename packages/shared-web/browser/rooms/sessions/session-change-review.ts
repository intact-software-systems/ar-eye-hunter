import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupSessionChange, GroupSessionPreview } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { RallarScheduledSessions } from './rallar-scheduled-sessions.ts';

interface ReviewedSessionChange {
    readonly state: Pick<RallarScheduledSessions.State, 'selected' | 'sessions'>;
    readonly reviewed: GroupSessionPreview;
    readonly action: GroupSessionChange['action'];
    readonly startsAtEpochMs: number | null;
}

// One instance per signed-in session. Reads that finish after a switch update only their captured instance.
export class SessionChangeReview {
    private readonly previews = new WeakSet<GroupSessionPreview>();

    observe(listed: readonly GroupSessionPreview[], selected: GroupSessionPreview | null): void {
        for (const item of listed) {
            this.previews.add(item);
        }
        if (selected) {
            this.previews.add(selected);
        }
    }

    change(input: ReviewedSessionChange): GroupSessionChange | null {
        if (!this.previews.has(input.reviewed)) {
            return null;
        }
        return reviewedSessionChange(input);
    }
}

/** A click survives a refresh only while the offer and the commitment it would release still match the review. */
function reviewedSessionChange(
    { state, reviewed, action, startsAtEpochMs }: ReviewedSessionChange
): GroupSessionChange | null {
    const current = state.selected && isSameGroupRef(state.selected.roomRef, reviewed.roomRef)
        ? state.selected
        : state.sessions.find((item) => isSameGroupRef(item.roomRef, reviewed.roomRef));
    if (
        !current || current.schedule.revision !== reviewed.schedule.revision ||
        current.participation !== reviewed.participation ||
        current.standbyOpen !== reviewed.standbyOpen
    ) {
        return null;
    }

    const accepting = action === 'accept-offer' || action === 'accept-standby';
    if (accepting && (!reviewed.offer || current.offer?.revision !== reviewed.offer.revision)) {
        return null;
    }
    const prior = action === 'accept-standby'
        ? 'previousSeatRoom'
        : action === 'confirm-standby'
        ? 'previousStandbyRoom'
        : null;
    if (prior) {
        const before = reviewed[prior];
        const now = current[prior];
        if (before && now ? !isSameGroupRef(before, now) : before !== now) {
            return null;
        }
    }
    return {
        action,
        startsAtEpochMs,
        expectedScheduleRevision: reviewed.schedule.revision,
        ...(accepting && reviewed.offer && { offerRevision: reviewed.offer.revision }),
        ...(prior && reviewed[prior] && { [prior]: reviewed[prior] })
    };
}
