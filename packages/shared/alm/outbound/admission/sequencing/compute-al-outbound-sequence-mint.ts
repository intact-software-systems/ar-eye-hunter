import type { ALMessage } from '../../../../al-contracts/al-contract.ts';
import { normalizeALQosPolicy, shouldPersistInbox } from '../../../../al-contracts/al-policy.ts';
import { resolveALMessageExpireAtMs } from '../../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type { ALOutboundDispatchPlan } from '../../al-outbound-message-runtime.ts';
import type { ALOutboundMessageReadDto, ALOutboundOrderingHead } from '../al-outbound-admission-store.ts';
import type { ALOutboundOrderingHeadRow } from '../decode-al-outbound-track-position-row.ts';
import {
    computeALOutboundRoomSentFloorMint,
    type ALOutboundRoomSentFloorRow
} from './al-outbound-room-sent-floor.ts';

/** A first admission of a plan whose outbound owns its track, and the head that track has reached; absent for none. */
export interface ALOutboundSequenceMintInput<TPrepared> {
    readonly plan: ALOutboundDispatchPlan<TPrepared>;
    readonly trackKey: string;
    readonly head: ALOutboundOrderingHeadRow | undefined;
    /** The track's room-wide sent position on a shared head; undefined for none, or a head the pair does not share. */
    readonly roomFloor: ALOutboundRoomSentFloorRow | undefined;
    /** Another carrier pair of the session mints on the same head. */
    readonly sharesHead: boolean;
    readonly nowMs: number;
}

/**
 * The sequence an owned track's admission takes and the head its commit writes: the next one for a message that states
 * none, or the stated one when it lies above the head. A stated sequence at or below the head would reuse a position
 * the track already sent, and a message stored at its receivers on a track of unstored ones (or the reverse) would land
 * in a receiver record apart from the track's earlier copies, so either plan is the `unsupported` drop and moves
 * nothing. The head's first mint fixes whether its receivers store the track, from the head row this read loads anyway.
 */
export function computeALOutboundSequenceMint<TPrepared>(
    input: ALOutboundSequenceMintInput<TPrepared>
): Pick<ALOutboundMessageReadDto<TPrepared>, 'plan' | 'orderingHead'> {
    const { plan, head } = input;
    const headSeq = head?.seq ?? 0;
    const stated = plan.msg.ordering?.seq;
    const storedAtReceiver = shouldPersistInbox(normalizeALQosPolicy(plan.msg).effective);
    if (head?.storedAtReceiver !== undefined && head.storedAtReceiver !== storedAtReceiver) {
        return toALOutboundUnsupportedMint(
            plan,
            `Ordering track ${input.trackKey} carries ${toALReceiverStorageName(head.storedAtReceiver)} sends; a ` +
                `${toALReceiverStorageName(storedAtReceiver)} send cannot join it, as its receivers keep the two apart`
        );
    }
    if (stated === undefined) {
        const seq = headSeq + 1;
        return {
            plan: { ...plan, msg: { ...plan.msg, ordering: { ...plan.msg.ordering, seq } } },
            orderingHead: toALOutboundMintedHead(input, { seq, storedAtReceiver })
        };
    }
    if (stated > headSeq) {
        return { plan, orderingHead: toALOutboundMintedHead(input, { seq: stated, storedAtReceiver }) };
    }
    return toALOutboundUnsupportedMint(
        plan,
        `Sequence ${stated} is not above sequence ${headSeq} its track ${input.trackKey} has reached`
    );
}

function toALReceiverStorageName(storedAtReceiver: boolean): string {
    return storedAtReceiver ? 'stored (local-inbox)' : 'unstored';
}

function toALOutboundUnsupportedMint<TPrepared>(
    plan: ALOutboundDispatchPlan<TPrepared>,
    dropReason: string
): Pick<ALOutboundMessageReadDto<TPrepared>, 'plan' | 'orderingHead'> {
    return {
        plan: { msg: plan.msg, dropReason, dropReasonCode: 'unsupported', lane: 'volatile', preparedMessages: [] },
        orderingHead: undefined
    };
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
 * On a shared head, a plan that records no recipient adds its sequence to the track's room-wide sent position, which
 * waits for the sequence's ordering report until the message expires. A message with no deadline writes no track row.
 */
function toALOutboundMintedHead<TPrepared>(
    input: ALOutboundSequenceMintInput<TPrepared>,
    minted: Pick<ALOutboundOrderingHead, 'seq' | 'storedAtReceiver'>
): ALOutboundOrderingHead {
    const { plan, roomFloor } = input;
    const { seq } = minted;
    const expiresAtMs = resolveALMessageExpireAtMs(plan.msg);
    return {
        trackKey: input.trackKey,
        seq,
        storedAtReceiver: minted.storedAtReceiver,
        observed: input.head,
        roomSentFloor: input.sharesHead && plan.recordsSentPositions === undefined && expiresAtMs !== undefined
            ? {
                observed: roomFloor,
                value: computeALOutboundRoomSentFloorMint(roomFloor, { seq, expiresAtMs }, input.nowMs)
            }
            : undefined
    };
}
