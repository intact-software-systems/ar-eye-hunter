import type { ALMessage } from '../../../../al-contracts/al-contract.ts';
import { resolveALMessageExpireAtMs } from '../../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type { ALOutboundDispatchPlan } from '../../al-outbound-message-runtime.ts';
import type { ALOutboundMessageReadDto, ALOutboundOrderingHead } from '../al-outbound-admission-store.ts';
import type { ALOutboundTrackPositionRow } from '../decode-al-outbound-track-position-row.ts';
import {
    computeALOutboundRoomSentFloorMint,
    type ALOutboundRoomSentFloorRow
} from './al-outbound-room-sent-floor.ts';
import { isALOutboundSequencedRoomSend } from './to-al-outbound-minting-plan.ts';

/** A first admission of a plan whose outbound owns its track, and the head that track has reached; absent for none. */
export interface ALOutboundSequenceMintInput<TPrepared> {
    readonly plan: ALOutboundDispatchPlan<TPrepared>;
    readonly trackKey: string;
    readonly head: ALOutboundTrackPositionRow | undefined;
    /** The track's room-wide sent position on a shared head; undefined for none, or a head the pair does not share. */
    readonly roomFloor: ALOutboundRoomSentFloorRow | undefined;
    /** Another carrier pair of the session mints on the same head. */
    readonly sharesHead: boolean;
    /** The admission is a hand-over of a sequence the recording carrier minted (`isALOutboundHandOverOnSharedHead`). */
    readonly handsOver: boolean;
    readonly nowMs: number;
}

/**
 * The sequence an owned track's admission takes and the head its commit writes: the next one for a message that states
 * none, or the stated one when it lies above the head. A stated sequence at or below the head would reuse a position
 * the track already sent, so its plan is the `unsupported` drop and moves nothing.
 */
export function computeALOutboundSequenceMint<TPrepared>(
    input: ALOutboundSequenceMintInput<TPrepared>
): Pick<ALOutboundMessageReadDto<TPrepared>, 'plan' | 'orderingHead'> {
    const { plan } = input;
    if (input.handsOver) {
        return { plan, orderingHead: toALOutboundHandedOverHead(input) };
    }
    const headSeq = input.head?.seq ?? 0;
    const stated = plan.msg.ordering?.seq;
    if (stated === undefined) {
        const seq = headSeq + 1;
        return {
            plan: { ...plan, msg: { ...plan.msg, ordering: { ...plan.msg.ordering, seq } } },
            orderingHead: toALOutboundMintedHead(input, seq)
        };
    }
    if (stated > headSeq) {
        return { plan, orderingHead: toALOutboundMintedHead(input, stated) };
    }
    return {
        plan: {
            msg: plan.msg,
            dropReason: `Sequence ${stated} is not above sequence ${headSeq} its track ${input.trackKey} has reached`,
            dropReasonCode: 'unsupported',
            lane: 'volatile',
            preparedMessages: []
        },
        orderingHead: undefined
    };
}

/**
 * A WS leg's first admission, beside the recording carrier on a shared head, of a room send that carrier admitted and
 * handed over: it mints nothing and carries the record that carrier stamped.
 */
export function isALOutboundHandOverOnSharedHead<TPrepared>(
    plan: ALOutboundDispatchPlan<TPrepared>,
    besideRecordingCarrier: boolean
): boolean {
    return besideRecordingCarrier && plan.mintsSequence !== true && plan.dropReasonCode === undefined &&
        isALOutboundSequencedRoomSend(plan.msg) && plan.msg.ordering?.priorSeqByRecipient !== undefined;
}

/**
 * On the WS leg, which asks for ordering reports, a sequence waits on the floor only while its copy asked for the
 * report that takes it off: a copy that states no origin word (a send that skips sequences, ruling 11) asks none, and
 * would hold every later RTC send on the track for the full wait until its message expired.
 */
export function toALOutboundReportedOrderingHead(
    head: ALOutboundOrderingHead | undefined,
    msg: ALMessage
): ALOutboundOrderingHead | undefined {
    return head?.roomSentFloor === undefined || msg.ordering?.reportAudience === true
        ? head
        : { ...head, roomSentFloor: undefined };
}

/**
 * A hand-over leaves the head where the recording carrier moved it, written only over the row this read saw, and adds
 * its sequence to the room-wide floor, so the recording carrier's next send on the track waits for its report (ruled
 * 2026-12-19): a report that names a recipient the dequeue dropped notes it, and that send states it below the
 * sequence. The recording carrier's own end of the hand-over put the sequence there first
 * (`toALOutboundHandOverFloorMutation`), so this adds it only where that end did not commit before this admission, as
 * an end retained as work, or where the hand-over met a row an earlier end had ended (a receipt exhausted, say), whose
 * hand-over writes neither floor nor stamp: every send of that row ran, as on `main`. A head the carrier never moved to
 * the sequence, or a message with no deadline, writes no track row.
 */
function toALOutboundHandedOverHead<TPrepared>(
    input: ALOutboundSequenceMintInput<TPrepared>
): ALOutboundOrderingHead | undefined {
    const { plan, head, roomFloor } = input;
    const seq = plan.msg.ordering?.seq;
    const expiresAtMs = resolveALMessageExpireAtMs(plan.msg);
    if (seq === undefined || expiresAtMs === undefined || head === undefined || head.seq < seq) {
        return undefined;
    }
    return {
        trackKey: input.trackKey,
        seq: head.seq,
        observedSeq: head.seq,
        roomSentFloor: {
            observed: roomFloor,
            value: computeALOutboundRoomSentFloorMint(roomFloor, { seq, expiresAtMs }, input.nowMs)
        }
    };
}

/**
 * On a shared head, a plan that records no recipient adds its sequence to the track's room-wide sent position, which
 * waits for the sequence's ordering report until the message expires. A message with no deadline writes no track row.
 */
function toALOutboundMintedHead<TPrepared>(
    input: ALOutboundSequenceMintInput<TPrepared>,
    seq: number
): ALOutboundOrderingHead {
    const { plan, roomFloor } = input;
    const expiresAtMs = resolveALMessageExpireAtMs(plan.msg);
    return {
        trackKey: input.trackKey,
        seq,
        observedSeq: input.head?.seq,
        roomSentFloor: input.sharesHead && plan.recordsSentPositions === undefined && expiresAtMs !== undefined
            ? {
                observed: roomFloor,
                value: computeALOutboundRoomSentFloorMint(roomFloor, { seq, expiresAtMs }, input.nowMs)
            }
            : undefined
    };
}
