import type { ALMessage } from '../../../../al-contracts/al-contract.ts';
import type { ALOrderingReportPayload } from '../../../../al-contracts/al-control.ts';
import { decodePersistedALMessageRow } from '../../../../al-contracts/al-message-persistence-validation.ts';
import { toALOrderingTrackKey } from '../../../../al-contracts/al-runtime.ts';
import type { Key, ResourceEntry } from '../../../../queuebox/ResourceEntry.ts';
import { ALAdmissionCorruptionError } from '../../../al-admission-decoder.ts';
import type { ALOutboundDispatchPlan } from '../../al-outbound-message-runtime.ts';
import { decodeALOutboundWorkEntry, toALOutboundWorkKey } from '../../al-outbound-work-entry.ts';
import type {
    ALOutboundMessageReadDto,
    ALOutboundOutgoingReadInput,
    ALOutboundPreparedMessageDecoder
} from '../al-outbound-admission-store.ts';
import type { ALStoredOutboundMessage } from '../al-outbound-admission-validation.ts';
import { computeALOrderingPriorSeqRecord } from '../compute-al-ordering-prior-seq-record.ts';
import { toALOutboundSentPositionPriors } from '../to-al-outbound-sent-position-priors.ts';
import type { ALOutboundTrackRowReads } from './read-al-outbound-sequence-mint.ts';
import {
    toALOutboundPriorsPastSuperseded,
    type ALOutboundObservedMessageSends,
    type ALOutboundObservedSend,
    type ALOutboundObservedSentRow,
    type ToALOutboundPriorsPastSupersededInput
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

/** The reads of one carrier pair's sent row and its sends in a session, bound to it, with the pair's namespace and decoder. */
export interface ALOutboundObservedSentRowReads<TPrepared> {
    readonly namespace: string;
    readonly decodePrepared: ALOutboundPreparedMessageDecoder<TPrepared>;
    readonly readStoredMessage: (msgId: string) => Promise<ALStoredOutboundMessage | undefined>;
    readonly readQueueItem: (key: Key) => Promise<ResourceEntry | undefined>;
}

/** The reads of the admission's session the record needs, bound to it, with the store's namespace and decoder. */
export interface ALOutboundSentPositionRecordReads<TPrepared> extends ALOutboundObservedSentRowReads<TPrepared> {
    readonly readTrackRows: (trackKey: string) => ALOutboundTrackRowReads;
    readonly nowMs: number;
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
    reads: ALOutboundSentPositionRecordReads<TPrepared>,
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
    const priors = await readSentPositionPriors(reads.readTrackRows(trackKey), plan.recordsSentPositions, reads.nowMs);
    const sentPositions = { trackKey, seq, priorSeqByRecipient: priors.priorSeqByRecipient };
    if (!recording.stampsCopy) {
        return { plan, sentPositions, endedSends: [] };
    }
    const rows = await Promise.all(input.supersededMsgIds.map((msgId) => readALOutboundObservedSentRow(reads, msgId)));
    const past = toALOutboundPriorsPastSuperseded({
        trackKey,
        priorSeqByRecipient: sentPositions.priorSeqByRecipient,
        reportedSeqByRecipient: priors.reportedSeqByRecipient,
        rows
    });
    const stamped = { ...sentPositions, priorSeqByRecipient: past.priorSeqByRecipient };
    const ordering = { ...plan.msg.ordering, priorSeqByRecipient: computeALOrderingPriorSeqRecord(stamped) };
    return { plan: { ...plan, msg: { ...plan.msg, ordering } }, sentPositions, endedSends: past.endedSends };
}

/**
 * Each recipient's last sequence sent on the track, `0` for one never sent it: one indexed read per recipient. On a
 * shared head, a recipient is also read at the last sequence another carrier's report named it in, and no lower than
 * any sequence of the track's room-wide sent position no report has named the audience of. The sequences those
 * reports named are returned beside the priors, for the latest-wins rule (`toALOutboundPriorsPastSuperseded`).
 */
async function readSentPositionPriors(
    reads: ALOutboundTrackRowReads,
    recipientPeerIds: readonly string[],
    nowMs: number
): Promise<Pick<ToALOutboundPriorsPastSupersededInput, 'priorSeqByRecipient' | 'reportedSeqByRecipient'>> {
    const { shared } = reads;
    const [roomFloor, positions, sharedPositions] = await Promise.all([
        shared?.readRoomSentFloor(),
        reads.readOwnPositions(recipientPeerIds),
        shared?.readPositions(recipientPeerIds) ?? []
    ]);
    return {
        priorSeqByRecipient: toALOutboundSentPositionPriors({
            recipientPeerIds,
            positions,
            sharedPositions,
            roomFloor,
            nowMs
        }),
        reportedSeqByRecipient: Object.fromEntries(
            recipientPeerIds.flatMap((recipientPeerId, index) => {
                const reported = sharedPositions[index];
                return reported === undefined ? [] : [[recipientPeerId, reported.seq]];
            })
        )
    };
}

/**
 * A pair's sent row of `msgId`, its canonical row, and every send its `sendEffectIds` name with the recipients each
 * serves and its status: one read each, the sends in parallel. A row or canonical row not found reads no sends.
 */
async function readALOutboundObservedSentRow<TPrepared>(
    reads: ALOutboundObservedSentRowReads<TPrepared>,
    msgId: string
): Promise<ALOutboundObservedSentRow> {
    const stored = await reads.readStoredMessage(msgId);
    const canonical = stored && await reads.readQueueItem(stored.reference.key);
    if (stored === undefined || canonical === undefined) {
        return { stored, canonical, sends: [] };
    }
    const message = decodePersistedALMessageRow(canonical);
    const sends = await Promise.all(
        stored.sendEffectIds.map((effectId) => readObservedSend(reads, effectId, message))
    );
    return { stored, canonical, sends };
}

/**
 * The sends of a message a pair recorded at the report's sequence, read as `readALOutboundObservedSentRow` reads them,
 * and whether the pair's row says the message ended (D1108); undefined when the pair recorded nobody at that sequence,
 * or its row of the message is gone.
 */
export async function readALOutboundRecordedSends<TPrepared>(
    reads: ALOutboundObservedSentRowReads<TPrepared>,
    recordedPositions: Readonly<Record<string, number>>,
    report: Pick<ALOrderingReportPayload, 'msgId' | 'seq'>
): Promise<ALOutboundObservedMessageSends | undefined> {
    if (!Object.values(recordedPositions).includes(report.seq)) {
        return undefined;
    }
    const row = await readALOutboundObservedSentRow(reads, report.msgId);
    return row.stored === undefined || row.canonical === undefined
        ? undefined
        : { ended: row.stored.ended, sends: row.sends };
}

async function readObservedSend<TPrepared>(
    reads: ALOutboundObservedSentRowReads<TPrepared>,
    effectId: string,
    message: ALMessage
): Promise<ALOutboundObservedSend> {
    const observed = await reads.readQueueItem(toALOutboundWorkKey(reads.namespace, effectId));
    if (observed === undefined) {
        return { effectId, observed };
    }
    const { payload } = decodeALOutboundWorkEntry(observed, reads.namespace, {
        decodePrepared: reads.decodePrepared,
        message
    });
    if (payload.kind !== 'send-prepared') {
        throw new ALAdmissionCorruptionError(JSON.stringify(observed.key), new TypeError('A send row is no send'));
    }
    return { effectId, observed, servedRecipientPeerIds: payload.servedRecipientPeerIds };
}
