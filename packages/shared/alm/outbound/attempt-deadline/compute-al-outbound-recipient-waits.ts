import { EntityStatus, type ResourceEntry } from '../../../queuebox/ResourceEntry.ts';
import { isPendingALOutboundWork } from '../al-outbound-work-entry.ts';

/** One copy of a message as stored: its send row, the next hop it goes to and the recipients it serves there. */
export interface ALOutboundHopCopy {
    readonly row: ResourceEntry;
    readonly hopPeerId: string;
    readonly servedPeerIds: readonly string[];
}

/** One next hop the message goes to now, the recipients its copy serves, and whether its channel is open. */
export interface ALOutboundPlannedHop {
    readonly hopPeerId: string;
    readonly servedPeerIds: readonly string[];
    readonly isOpen: boolean;
}

/**
 * Where the answer of one recipient stands: its copies wait at open channels, the newest copy left at `leftAtMs`, or
 * nothing of the message is on its way, as when its channel is closed or a hop it is now reached through has no copy.
 */
export type ALOutboundRecipientWait =
    | Readonly<{ kind: 'queued' | 'uncopied'; peerId: string; }>
    | Readonly<{ kind: 'left'; peerId: string; leftAtMs: number; }>;

export interface ComputeALOutboundRecipientWaitsInput {
    /** Of every attempt. */
    readonly copies: readonly ALOutboundHopCopy[];
    readonly plannedHops: readonly ALOutboundPlannedHop[];
    readonly peerIds: readonly string[];
}

/** The wait of each of `peerIds`. */
export function computeALOutboundRecipientWaits(
    { copies, plannedHops, peerIds }: ComputeALOutboundRecipientWaitsInput
): readonly ALOutboundRecipientWait[] {
    return peerIds.map((peerId) => {
        const serving = copies.filter(({ servedPeerIds }) => servedPeerIds.includes(peerId));
        const hops = plannedHops.filter(({ servedPeerIds }) => servedPeerIds.includes(peerId));
        const queued = serving.filter(({ row }) => isPendingALOutboundWork(row));
        if (queued.length > 0) {
            const isCarried = queued.some((copy) =>
                hops.some(({ hopPeerId, isOpen }) => isOpen && hopPeerId === copy.hopPeerId)
            );
            const isEveryHopCopied = hops.every(({ hopPeerId }) =>
                serving.some((copy) => copy.hopPeerId === hopPeerId)
            );
            return { kind: isCarried && isEveryHopCopied ? 'queued' : 'uncopied', peerId };
        }
        const leftAtMs = serving.flatMap(({ row }) => toLeftAtMs(row));
        return leftAtMs.length === 0
            ? { kind: 'uncopied', peerId }
            : { kind: 'left', peerId, leftAtMs: Math.max(...leftAtMs) };
    });
}

/** When the copy of a send row left for its carrier: none for one that has not, and one instant for one that has. */
export function toLeftAtMs({ status, dequeueAudit }: ResourceEntry): readonly number[] {
    return status === EntityStatus.COMPLETED && dequeueAudit.endTs !== undefined
        ? [dequeueAudit.endTs.epochMilliseconds]
        : [];
}
