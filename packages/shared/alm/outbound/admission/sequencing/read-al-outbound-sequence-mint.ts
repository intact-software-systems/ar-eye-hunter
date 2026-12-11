import type { ALMessage } from '../../../../al-contracts/al-contract.ts';
import type { ALOutboundDispatchPlan } from '../../al-outbound-message-runtime.ts';
import type { ALOutboundMessageReadDto } from '../al-outbound-admission-store.ts';
import type { ALOutboundTrackPositionRow } from '../decode-al-outbound-track-position-row.ts';
import type { ALOutboundRoomSentFloorRow } from './al-outbound-room-sent-floor.ts';
import { computeALOutboundSequenceMint } from './compute-al-outbound-sequence-mint.ts';
import { isALOutboundSequencedRoomSend } from './to-al-outbound-minting-plan.ts';

/** The ordering rows of one track an admission reads, bound to its session. */
export interface ALOutboundTrackRowReads {
    readonly readHead: () => Promise<ALOutboundTrackPositionRow | undefined>;
    /** Each recipient's sent-position row in this pair's own namespace, in `recipientPeerIds` order. */
    readonly readOwnPositions: (
        recipientPeerIds: readonly string[]
    ) => Promise<readonly (ALOutboundTrackPositionRow | undefined)[]>;
    /** The rows of the head the session's carrier pairs share; undefined for a pair whose head is its own. */
    readonly shared: ALOutboundSharedTrackRowReads | undefined;
}

export interface ALOutboundSharedTrackRowReads {
    readonly readPositions: (
        recipientPeerIds: readonly string[]
    ) => Promise<readonly (ALOutboundTrackPositionRow | undefined)[]>;
    readonly readRoomSentFloor: () => Promise<ALOutboundRoomSentFloorRow | undefined>;
    /** This pair's copy of a sequence on the track once its sent row ended; undefined for one not ended or not held. */
    readonly readEndedCopy: (seq: number) => Promise<ALMessage | undefined>;
}

/** A first admission's mint, and the room-wide floor it read on a shared head: undefined where it read none. */
export interface ALOutboundSequenceMintRead<TPrepared>
    extends Pick<ALOutboundMessageReadDto<TPrepared>, 'plan' | 'orderingHead'> {
    readonly roomFloor: { readonly observed: ALOutboundRoomSentFloorRow | undefined; } | undefined;
}

export interface ReadALOutboundSequenceMintInput<TPrepared> {
    /** The first admission's plan, of a message with no sent row. */
    readonly plan: ALOutboundDispatchPlan<TPrepared>;
    readonly trackKey: string;
    /** The pair is the WS leg beside a recording carrier, which asks the ordering report. */
    readonly asksReports: boolean;
}

/**
 * An admission whose plan owns its track reads the head it reached: a message naming no sequence takes the next one,
 * and a stated one must lie above it (`computeALOutboundSequenceMint`). Only a message with no sent row reads it -- a
 * first attempt, or the replay of the request a lost commit retained -- so a re-admission keeps the sequence its row
 * holds. On a shared head a minting admission, and the WS leg's first admission of a sequence RTC fixed (a hand-over,
 * D1108), also read the track's room-wide floor, which `toALOutboundAdmittedRoomSentFloor` may add the sequence to.
 */
export async function readALOutboundSequenceMint<TPrepared>(
    reads: ALOutboundTrackRowReads,
    input: ReadALOutboundSequenceMintInput<TPrepared>
): Promise<ALOutboundSequenceMintRead<TPrepared>> {
    const { plan, trackKey } = input;
    const minting = plan.mintsSequence === true;
    const handedOver = !minting && input.asksReports && isALOutboundSequencedRoomSend(plan.msg);
    const [head, roomFloor] = await Promise.all([
        minting ? reads.readHead() : undefined,
        reads.shared !== undefined && (minting || handedOver)
            ? reads.shared.readRoomSentFloor().then((observed) => ({ observed }))
            : undefined
    ]);
    const mint = minting ? computeALOutboundSequenceMint({ plan, trackKey, head }) : { plan, orderingHead: undefined };
    return { ...mint, roomFloor };
}
