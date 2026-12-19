import { ALAdmissionBackendConflictError } from '../../../ALAdmissionBackendConflictError.ts';

/**
 * The conditional write that lost: a bundle commit (`commitBundle`, `commitBundles`: dispatch, repair, the repair-hint
 * follow-up, the ACK window, the first-hop wait, a message end, a receipt or an ordering report), or a peer control's
 * admission, with the not-yet-in-sync retry a NACK commits beside it.
 */
export type ALOutboundConflictedWrite = 'bundle' | 'control-admission';

/**
 * The fence that decided a lost write: the sender's version row, the message's own version (with, for a control, the
 * message's owner), a retained admission that changed, a work row the write observed that moved, a guarded or identity
 * row, a canonical message or identity fact the commit re-read that moved, two bundles of one group writing the same
 * row, or `backend`: a fence the store does not know, such as a conflict the backend itself raised at commit, which may
 * hide any of the others.
 */
export type ALOutboundCommitFence =
    | 'sender-version'
    | 'message-version'
    | 'pending-admission'
    | 'observed-work'
    | 'guarded-row'
    | 'canonical-fact'
    | 'shared-write'
    | 'backend';

/** How many writes of one kind one fence made lose. */
export interface ALOutboundCommitConflictCount {
    readonly write: ALOutboundConflictedWrite;
    readonly fence: ALOutboundCommitFence;
    readonly count: number;
}

/** A conflict a store's own fence check raised, naming that fence; the store's public boundary still returns `conflict`. */
export class ALOutboundFenceConflictError extends ALAdmissionBackendConflictError {
    readonly fence: ALOutboundCommitFence;

    constructor(fence: ALOutboundCommitFence, message: string) {
        super(message);
        this.fence = fence;
    }
}

/** The fence a caught conflict names; one the backend raised names none of the store's. */
export function resolveALOutboundCommitFence(error: ALAdmissionBackendConflictError): ALOutboundCommitFence {
    return error instanceof ALOutboundFenceConflictError ? error.fence : 'backend';
}

/**
 * The lost writes of one store pair since it was built, by write and fence. It only counts: recording one changes no
 * commit, retry or schedule. Its keys are the few pairs of write and fence, so it stays that small.
 */
export class ALOutboundCommitConflictTally {
    private readonly counts = new Map<string, ALOutboundCommitConflictCount>();

    record(write: ALOutboundConflictedWrite, fence: ALOutboundCommitFence): void {
        const key = `${write}:${fence}`;
        this.counts.set(key, { write, fence, count: (this.counts.get(key)?.count ?? 0) + 1 });
    }

    /** Every count so far, in the order its pair first lost. */
    getCounts(): readonly ALOutboundCommitConflictCount[] {
        return [...this.counts.values()];
    }
}

/** The writes lost between two readings of one tally, the pairs that lost none left out. */
export function computeALOutboundCommitConflictDelta(
    before: readonly ALOutboundCommitConflictCount[],
    after: readonly ALOutboundCommitConflictCount[]
): readonly ALOutboundCommitConflictCount[] {
    return after.flatMap((current) => {
        const earlier = before.find((count) => count.write === current.write && count.fence === current.fence);
        const count = current.count - (earlier?.count ?? 0);
        return count > 0 ? [{ ...current, count }] : [];
    });
}
