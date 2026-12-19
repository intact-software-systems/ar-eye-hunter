import { toALOrderingTrackKey } from '../../../../al-contracts/al-runtime.ts';
import type { ALOutboundDispatchPlan } from '../../al-outbound-message-runtime.ts';
import type { ALOutboundMessageReadDto, ALOutboundOutgoingReadInput } from '../al-outbound-admission-store.ts';
import type { ALStoredOutboundMessage } from '../al-outbound-admission-validation.ts';
import { computeALOrderingPriorSeqRecord } from '../compute-al-ordering-prior-seq-record.ts';
import type { ALOutboundStoredSends } from '../read-al-outbound-stored-sends.ts';
import {
    toALOutboundPriorsPastSuperseded,
    type ALOutboundSupersededRow
} from './to-al-outbound-priors-past-superseded.ts';

/** Whether a read records its plan's recipients' positions, and whether it also stamps the record on its copy. */
export interface ALOutboundSentPositionRecording {
    /** The row holds no positions yet. */
    readonly unrecorded: boolean;
    /** A first admission that is no dequeue: its copy carries the record. */
    readonly stampsCopy: boolean;
}

/** A row records until it holds positions; only a first admission that is no dequeue stamps its copy too. */
export function toALOutboundSentPositionRecording<TPrepared>(
    input: ALOutboundOutgoingReadInput<TPrepared>,
    stored: ALStoredOutboundMessage | undefined
): ALOutboundSentPositionRecording {
    return {
        unrecorded: stored === undefined || stored.sentPositions === null,
        stampsCopy: stored === undefined && input.intent !== 'dequeue'
    };
}

/** The reads of the admission's session the record needs, bound to it. */
export interface ALOutboundSentPositionRecordReads {
    readonly readStoredMessage: (msgId: string) => Promise<ALStoredOutboundMessage | undefined>;
    /** The canonical row and send rows of a row the admission supersedes (`readALOutboundStoredSends`). */
    readonly readStoredSends: (stored: ALStoredOutboundMessage) => Promise<ALOutboundStoredSends>;
    /** Each recipient's last sequence sent on the track, `0` for one never sent it. */
    readonly readSentPositions: (
        trackKey: string,
        recipientPeerIds: readonly string[]
    ) => Promise<Readonly<Record<string, number>>>;
}

export interface ReadALOutboundSentPositionRecordInput<TPrepared> {
    readonly plan: ALOutboundDispatchPlan<TPrepared>;
    readonly recording: ALOutboundSentPositionRecording;
    /** The messages the admission newly supersedes on its track, each read with its sends. */
    readonly supersededMsgIds: readonly string[];
}

/**
 * An admission whose plan names the recipients it records reads their positions on its track, after the sequence
 * is known; the commit keeps them on the sent row and moves each recipient to the copy's sequence under the sender
 * version this session read. Only a row that holds no positions yet records -- a first attempt, the replay of the
 * request a lost commit retained, or a WS row's first dequeue -- so a re-admission keeps what its row holds. A
 * first admission stamps its copy with the record (`computeALOrderingPriorSeqRecord`), past each superseded
 * sequence no carrier sent a recipient (`toALOutboundPriorsPastSuperseded`); a dequeue's copy is the row as
 * admitted, and its carrier derives each copy's entry from the kept positions.
 */
export async function readALOutboundSentPositionRecord<TPrepared>(
    reads: ALOutboundSentPositionRecordReads,
    input: ReadALOutboundSentPositionRecordInput<TPrepared>
): Promise<Pick<ALOutboundMessageReadDto<TPrepared>, 'plan' | 'sentPositions' | 'endedSends'>> {
    const { plan, recording } = input;
    const trackKey = toALOrderingTrackKey(plan.msg);
    const seq = plan.msg.ordering?.seq;
    if (
        plan.recordsSentPositions === undefined || !recording.unrecorded || trackKey === undefined || seq === undefined
    ) {
        return { plan, sentPositions: undefined, endedSends: [] };
    }
    const sentPositions = {
        trackKey,
        seq,
        priorSeqByRecipient: await reads.readSentPositions(trackKey, plan.recordsSentPositions)
    };
    if (!recording.stampsCopy) {
        return { plan, sentPositions, endedSends: [] };
    }
    const rows = await Promise.all(input.supersededMsgIds.map((msgId) => readSupersededRow(reads, msgId)));
    const past = toALOutboundPriorsPastSuperseded({
        trackKey,
        priorSeqByRecipient: sentPositions.priorSeqByRecipient,
        rows
    });
    const stamped = { ...sentPositions, priorSeqByRecipient: past.priorSeqByRecipient };
    const ordering = { ...plan.msg.ordering, priorSeqByRecipient: computeALOrderingPriorSeqRecord(stamped) };
    return { plan: { ...plan, msg: { ...plan.msg, ordering } }, sentPositions, endedSends: past.endedSends };
}

async function readSupersededRow(
    reads: ALOutboundSentPositionRecordReads,
    msgId: string
): Promise<ALOutboundSupersededRow> {
    const stored = await reads.readStoredMessage(msgId);
    return stored === undefined
        ? { stored, canonical: undefined, sends: [] }
        : { stored, ...await reads.readStoredSends(stored) };
}
