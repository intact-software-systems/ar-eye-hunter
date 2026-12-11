import type { ALMessage } from '../../../../al-contracts/al-contract.ts';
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
import type { ALOutboundTrackPositionRow } from '../decode-al-outbound-track-position-row.ts';
import { toALOutboundSentPositionPriors } from '../to-al-outbound-sent-position-priors.ts';
import type { ALOutboundSharedTrackRowReads, ALOutboundTrackRowReads } from './read-al-outbound-sequence-mint.ts';
import {
    toALOutboundPriorsPastSuperseded,
    type ALOutboundSupersededRow,
    type ALOutboundSupersededSend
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

/** The reads of the admission's session the record needs, bound to it, with the store's namespace and decoder. */
export interface ALOutboundSentPositionRecordReads<TPrepared> {
    readonly namespace: string;
    readonly decodePrepared: ALOutboundPreparedMessageDecoder<TPrepared>;
    readonly readStoredMessage: (msgId: string) => Promise<ALStoredOutboundMessage | undefined>;
    readonly readQueueItem: (key: Key) => Promise<ResourceEntry | undefined>;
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
    const sentPositions = {
        trackKey,
        seq,
        priorSeqByRecipient: await readSentPositionPriors(
            reads.readTrackRows(trackKey),
            plan.recordsSentPositions,
            reads.nowMs
        )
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

/**
 * Each recipient's last sequence sent on the track, `0` for one never sent it: one indexed read per recipient. On a
 * shared head, a recipient is also read at the last sequence another carrier's report named it in, and no lower than
 * any sequence of the track's room-wide sent position no report has named the audience of; a sequence of this pair's
 * the WS leg took over is read through its origin record.
 */
async function readSentPositionPriors(
    reads: ALOutboundTrackRowReads,
    recipientPeerIds: readonly string[],
    nowMs: number
): Promise<Readonly<Record<string, number>>> {
    const { shared } = reads;
    const [roomFloor, positions, sharedPositions] = await Promise.all([
        shared?.readRoomSentFloor(),
        reads.readOwnPositions(recipientPeerIds),
        shared?.readPositions(recipientPeerIds) ?? []
    ]);
    const handedOverRecords = shared === undefined ? new Map() : await readHandedOverRecords(shared, positions);
    return toALOutboundSentPositionPriors({
        recipientPeerIds,
        positions,
        sharedPositions,
        roomFloor,
        handedOverRecords,
        nowMs
    });
}

/**
 * The origin record of each sequence a recipient was last sent on this pair that the WS leg took over and asked the
 * ordering report of (D1108): this pair ended it at the hand-over, and the canonical copy both pairs share carries the
 * WS leg's word (`reportAudience`). One read per distinct sequence.
 */
async function readHandedOverRecords(
    shared: ALOutboundSharedTrackRowReads,
    positions: readonly (ALOutboundTrackPositionRow | undefined)[]
): Promise<ReadonlyMap<number, Readonly<Record<string, number>>>> {
    const seqs = [...new Set(positions.flatMap((row) => row === undefined ? [] : [row.seq]))];
    const records = await Promise.all(seqs.map(async (seq) => {
        const ordering = (await shared.readEndedCopy(seq))?.ordering;
        return ordering?.reportAudience === true ? [[seq, ordering.originPriorSeqByRecipient ?? {}] as const] : [];
    }));
    return new Map(records.flat());
}

async function readSupersededRow<TPrepared>(
    reads: ALOutboundSentPositionRecordReads<TPrepared>,
    msgId: string
): Promise<ALOutboundSupersededRow> {
    const stored = await reads.readStoredMessage(msgId);
    const canonical = stored && await reads.readQueueItem(stored.reference.key);
    if (stored === undefined || canonical === undefined) {
        return { stored, canonical, sends: [] };
    }
    const message = decodePersistedALMessageRow(canonical);
    const sends = await Promise.all(
        stored.sendEffectIds.map((effectId) => readSupersededSend(reads, effectId, message))
    );
    return { stored, canonical, sends };
}

async function readSupersededSend<TPrepared>(
    reads: ALOutboundSentPositionRecordReads<TPrepared>,
    effectId: string,
    message: ALMessage
): Promise<ALOutboundSupersededSend> {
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
