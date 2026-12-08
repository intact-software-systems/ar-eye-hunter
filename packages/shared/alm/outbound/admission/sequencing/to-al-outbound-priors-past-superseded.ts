import type { ALMessage } from '../../../../al-contracts/al-contract.ts';
import { decodePersistedALMessageRow } from '../../../../al-contracts/al-message-persistence-validation.ts';
import { resolveALOrderingPriorSeq } from '../../../../al-contracts/al-runtime.ts';
import { EntityStatus, type ResourceEntry } from '../../../../queuebox/ResourceEntry.ts';
import type { ALStoredOutboundMessage } from '../al-outbound-admission-validation.ts';

/** A row a latest-wins admission supersedes, with its canonical row as the admission's read found it. */
export interface ALOutboundSupersededRow {
    readonly stored: ALStoredOutboundMessage | undefined;
    readonly canonical: ResourceEntry | undefined;
}

/**
 * The stamped copies of the superseded rows on `trackKey` that no carrier was handed: a canonical row still awaiting its
 * physical dispatch, which completes only in the commit that writes the row's sends (`computeALOutboundDispatch`). That
 * dispatch fences the sender version this admission's commit moves, so it re-reads the row superseded and never sends
 * it.
 */
export function toALOutboundUnsentSupersededCopies(
    trackKey: string,
    rows: readonly ALOutboundSupersededRow[]
): readonly ALMessage[] {
    return rows.flatMap(({ stored, canonical }) =>
        stored?.orderingTrackKey === trackKey && canonical !== undefined && canonical.status !== EntityStatus.COMPLETED
            ? [decodePersistedALMessageRow(canonical)]
            : []
    );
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
