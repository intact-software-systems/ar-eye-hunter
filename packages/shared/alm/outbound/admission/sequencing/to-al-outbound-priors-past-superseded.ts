import type { ALMessage } from '../../../../al-contracts/al-contract.ts';
import { decodePersistedALMessageRow } from '../../../../al-contracts/al-message-persistence-validation.ts';
import { resolveALOrderingPriorSeq } from '../../../../al-contracts/al-runtime.ts';
import { NOT_COMPLETED_RETRYABLE_STATUSES, type ResourceEntry } from '../../../../queuebox/ResourceEntry.ts';
import type { ALStoredOutboundMessage } from '../al-outbound-admission-validation.ts';

/** A send row a superseded row's dispatches wrote, as a latest-wins admission's read found it. */
export interface ALOutboundSupersededSend {
    readonly effectId: string;
    readonly observed: ResourceEntry | undefined;
}

/** A send of a superseded row no carrier has finished, as the admission read it: that admission's commit ends it. */
export interface ALOutboundEndedSend {
    readonly effectId: string;
    readonly observed: ResourceEntry;
}

/** A row a latest-wins admission supersedes, with its canonical row and the sends its `sendEffectIds` name, as read. */
export interface ALOutboundSupersededRow {
    readonly stored: ALStoredOutboundMessage | undefined;
    readonly canonical: ResourceEntry | undefined;
    readonly sends: readonly ALOutboundSupersededSend[];
}

/** The superseded rows on one track no carrier was handed: their stamped copies, and the sends the commit ends. */
export interface ALOutboundUnsentSuperseded {
    readonly copies: readonly ALMessage[];
    readonly endedSends: readonly ALOutboundEndedSend[];
}

/**
 * The superseded rows on `trackKey` whose every send is still waiting for a carrier, or that have none: a held row,
 * whose sends only the dequeue that fences the sender version writes, or a dispatched row whose sends the carrier has
 * not yet taken. Each such send is ended in the admission's commit, which conflicts if one moved since the read or a
 * carrier holds it, so the copies read here were handed to no carrier. A send that settled, or whose row is gone,
 * keeps its row's place.
 */
export function toALOutboundUnsentSuperseded(
    trackKey: string,
    rows: readonly ALOutboundSupersededRow[]
): ALOutboundUnsentSuperseded {
    const unsent = rows.flatMap(({ stored, canonical, sends }) => {
        const waiting = sends.filter(isALOutboundWaitingSend);
        return stored?.orderingTrackKey === trackKey && canonical !== undefined && waiting.length === sends.length
            ? [{ copy: decodePersistedALMessageRow(canonical), sends: waiting }]
            : [];
    });
    return {
        copies: unsent.map((row) => row.copy),
        endedSends: unsent.flatMap((row) => row.sends)
    };
}

/** A send no carrier has finished: new, waiting to retry, or held under a lease that settles or is reclaimed. */
function isALOutboundWaitingSend(send: ALOutboundSupersededSend): send is ALOutboundEndedSend {
    return send.observed !== undefined && NOT_COMPLETED_RETRYABLE_STATUSES.has(send.observed.status);
}

/**
 * A recipient last recorded at a superseded sequence no carrier was handed is owed nothing of it (latest-wins): the copy
 * names it the prior that sequence's own stamped copy named, so a recipient still there reads the copy as an omission. A
 * superseded sequence a carrier was handed keeps its place: a recipient that lost it reads the copy as an omission
 * anyway, and a later copy never names a prior below a sequence a recipient may hold.
 */
export function toALOutboundPriorsPastUnsent(
    priorSeqByRecipient: Readonly<Record<string, number>>,
    unsent: readonly ALMessage[]
): Readonly<Record<string, number>> {
    return Object.fromEntries(
        Object.entries(priorSeqByRecipient).map(([recipientPeerId, priorSeq]) => {
            const copy = unsent.find((message) => message.ordering?.seq === priorSeq);
            return [recipientPeerId, (copy && resolveALOrderingPriorSeq(copy, recipientPeerId)) ?? priorSeq];
        })
    );
}
