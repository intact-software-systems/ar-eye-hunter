import type { ALMessage } from '../../../../al-contracts/al-contract.ts';
import { decodePersistedALMessageRow } from '../../../../al-contracts/al-message-persistence-validation.ts';
import { resolveALOrderingPriorSeq } from '../../../../al-contracts/al-runtime.ts';
import {
    EntityStatus,
    NEW_AND_RETRY_STATUSES,
    NOT_COMPLETED_RETRYABLE_STATUSES,
    type ResourceEntry
} from '../../../../queuebox/ResourceEntry.ts';
import type { ALStoredOutboundMessage } from '../al-outbound-admission-validation.ts';

/**
 * A send row a sent row's dispatches wrote, as a read found it: with the recipients it stored it serves (`null`: every
 * recipient the row records), or gone.
 */
export type ALOutboundObservedSend =
    | Readonly<{ effectId: string; observed: ResourceEntry; servedRecipientPeerIds: readonly string[] | null; }>
    | Readonly<{ effectId: string; observed: undefined; }>;

/** A message's sends in one carrier pair as a read found them, and whether that pair's sent row says the message ended. */
export interface ALOutboundObservedMessageSends {
    readonly ended: boolean;
    readonly sends: readonly ALOutboundObservedSend[];
}

/** A send of a superseded row no carrier has finished, as the admission read it: that admission's commit ends it. */
export interface ALOutboundEndedSend {
    readonly effectId: string;
    readonly observed: ResourceEntry;
    /** The superseded message's identity, which the commit's settlement of the send names. */
    readonly msgId: string;
    readonly traceId: string;
}

/** A sent row with its canonical row and the sends its `sendEffectIds` name, as read. */
export interface ALOutboundObservedSentRow {
    readonly stored: ALStoredOutboundMessage | undefined;
    readonly canonical: ResourceEntry | undefined;
    readonly sends: readonly ALOutboundObservedSend[];
}

export interface ToALOutboundPriorsPastSupersededInput {
    readonly trackKey: string;
    /** Each recorded recipient's position on the track, as the admission read it. */
    readonly priorSeqByRecipient: Readonly<Record<string, number>>;
    /**
     * Each recipient's last sequence another carrier's ordering report named it sent, in the namespace the session's
     * pairs share; absent for one no report named, and empty for a pair whose head is its own.
     */
    readonly reportedSeqByRecipient: Readonly<Record<string, number>>;
    readonly rows: readonly ALOutboundObservedSentRow[];
}

/** The priors a latest-wins copy names, and the superseded sends its commit ends. */
export interface ALOutboundPriorsPastSuperseded {
    readonly priorSeqByRecipient: Readonly<Record<string, number>>;
    readonly endedSends: readonly ALOutboundEndedSend[];
}

/**
 * A recipient recorded at a superseded sequence of `trackKey` that none of that row's sends serving it handed to a
 * carrier is owed nothing of it (latest-wins): the copy names it the prior that sequence's own stamped copy named, so a
 * recipient still there reads the copy as an omission, and the commit ends those waiting sends. A row with no send (a
 * held row) serves no recipient yet, and a send a cancel or hand-over aborted before any submission (D1108) served it
 * nothing. Every other recipient keeps its place, since it may hold the sequence and a later copy never names a prior
 * below a sequence a recipient may hold: one a send serving it completed, every recipient of a row whose send row
 * is gone, whose served recipients nobody can read, and one another carrier's ordering report named sent that sequence
 * (`reportedSeqByRecipient`), which this pair's waiting sends then owe nothing and the commit still ends. A send a
 * carrier holds under its lease counts as waiting, and the commit that ends it conflicts until it settles or its lease
 * is reclaimed.
 */
export function toALOutboundPriorsPastSuperseded(
    input: ToALOutboundPriorsPastSupersededInput
): ALOutboundPriorsPastSuperseded {
    const rows = input.rows.flatMap(({ stored, canonical, sends }) =>
        stored?.orderingTrackKey === input.trackKey && stored.orderingSeq !== null && canonical !== undefined
            ? [{ seq: stored.orderingSeq, copy: decodePersistedALMessageRow(canonical), sends }]
            : []
    );
    const priorSeqByRecipient: Record<string, number> = {};
    const ended = new Map<string, ALOutboundEndedSend>();
    for (const [recipientPeerId, priorSeq] of Object.entries(input.priorSeqByRecipient)) {
        const row = rows.find((candidate) => candidate.seq === priorSeq);
        const unsent = row === undefined ? undefined : toALOutboundUnsentSends(row, recipientPeerId);
        const reported = input.reportedSeqByRecipient[recipientPeerId] === priorSeq;
        priorSeqByRecipient[recipientPeerId] = row === undefined || unsent === undefined || reported
            ? priorSeq
            : resolveALOrderingPriorSeq(row.copy, recipientPeerId) ?? priorSeq;
        unsent?.forEach((send) => ended.set(send.effectId, send));
    }
    return { priorSeqByRecipient, endedSends: [...ended.values()] };
}

/** The sends of `row` serving `recipientPeerId`, when every one still waits for a carrier; absent when one does not. */
function toALOutboundUnsentSends(
    row: { readonly copy: ALMessage; readonly sends: readonly ALOutboundObservedSend[]; },
    recipientPeerId: string
): readonly ALOutboundEndedSend[] | undefined {
    const { msgId, traceId } = row.copy.id;
    const serving: ALOutboundEndedSend[] = [];
    for (const send of row.sends) {
        if (send.observed === undefined) {
            return undefined;
        }
        if (!servesALOutboundRecipient(send, recipientPeerId) || send.observed.status === EntityStatus.ABORTED) {
            continue;
        }
        if (!NOT_COMPLETED_RETRYABLE_STATUSES.has(send.observed.status)) {
            return undefined;
        }
        serving.push({ effectId: send.effectId, observed: send.observed, msgId, traceId });
    }
    return serving;
}

/**
 * Whether any of a message's sends may have reached `recipientPeerId`, or still may. Only two never will: one a cancel
 * or hand-over aborted before any submission (D1108), and one of an ended message still waiting that no attempt has
 * run, which its claim finishes unsent. A send serving the recipient in any other state may: in flight under its lease,
 * or waiting while the pair has not ended the message, since its carrier still sends it. So may every send whose row
 * is gone, since whom it served cannot be read, and so may a message the pair has not ended whose row names no send
 * yet (a held row): its dispatch still writes them. An ended message with no send reached nobody.
 */
export function mayALOutboundSendsReach(message: ALOutboundObservedMessageSends, recipientPeerId: string): boolean {
    if (message.sends.length === 0) {
        return !message.ended;
    }
    return message.sends.some((send) =>
        send.observed === undefined ||
        (servesALOutboundRecipient(send, recipientPeerId) && !isALOutboundSendUnsubmitted(send.observed, message.ended))
    );
}

function isALOutboundSendUnsubmitted(observed: ResourceEntry, ended: boolean): boolean {
    return observed.status === EntityStatus.ABORTED ||
        (ended && NEW_AND_RETRY_STATUSES.has(observed.status) && observed.dequeueAudit.attempts === 0);
}

function servesALOutboundRecipient(
    send: Extract<ALOutboundObservedSend, { observed: ResourceEntry; }>,
    recipientPeerId: string
): boolean {
    return send.servedRecipientPeerIds === null || send.servedRecipientPeerIds.includes(recipientPeerId);
}
