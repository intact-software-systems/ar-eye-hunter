import { EntityStatus, type ResourceEntry } from '../../../queuebox/ResourceEntry.ts';
import { isPendingALOutboundWork } from '../al-outbound-work-entry.ts';

/** One copy of a message: its send row, the recipients it serves, and whether its carrier still has a way for it. */
export interface ALOutboundRecipientCopy {
    readonly row: ResourceEntry;
    readonly servedPeerIds: readonly string[];
    /** Of a queued copy: its channel is open, and the message still goes through its hop. */
    readonly isCarried: boolean;
}

/**
 * Where the answer of one recipient stands: a copy waits at an open channel, a copy waits for a channel or a hop that is
 * gone or not there yet, the newest copy left at `leftAtMs`, or no copy serves it.
 */
export type ALOutboundRecipientWait =
    | Readonly<{ kind: 'queued' | 'stranded' | 'uncopied'; peerId: string; }>
    | Readonly<{ kind: 'left'; peerId: string; leftAtMs: number; }>;

/** The wait of each of `peerIds`, from the copies of every attempt of the message. */
export function computeALOutboundRecipientWaits(
    copies: readonly ALOutboundRecipientCopy[],
    peerIds: readonly string[]
): readonly ALOutboundRecipientWait[] {
    return peerIds.map((peerId) => {
        const serving = copies.filter(({ servedPeerIds }) => servedPeerIds.includes(peerId));
        const queued = serving.filter(({ row }) => isPendingALOutboundWork(row));
        if (queued.length > 0) {
            return { kind: queued.some(({ isCarried }) => isCarried) ? 'queued' : 'stranded', peerId };
        }
        const leftAtMs = serving.flatMap(({ row: { status, dequeueAudit } }) =>
            status === EntityStatus.COMPLETED && dequeueAudit.endTs !== undefined
                ? [dequeueAudit.endTs.epochMilliseconds]
                : []
        );
        return leftAtMs.length === 0
            ? { kind: 'uncopied', peerId }
            : { kind: 'left', peerId, leftAtMs: Math.max(...leftAtMs) };
    });
}
