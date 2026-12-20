import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALOrderingReportPayload } from '../../../al-contracts/al-control.ts';
import { resolveALOrderingPriorSeq } from '../../../al-contracts/al-runtime.ts';
import type {
    ALOutboundReportDroppedPositions,
    ALOutboundReportTrackPositions
} from '../admission/al-outbound-admission-store.ts';
import type { ALStoredOutboundMessage } from '../admission/al-outbound-admission-validation.ts';
import type { ALOutboundTrackPositionRow } from '../admission/decode-al-outbound-track-position-row.ts';
import type { ALOutboundDroppedPositions } from '../admission/sequencing/al-outbound-dropped-positions.ts';
import type { ALOutboundRoomSentFloorRow } from '../admission/sequencing/al-outbound-room-sent-floor.ts';

/** The reads of one admission read session a report's track rows take, in the namespace the session's pairs share. */
export interface ALOutboundReportTrackReads {
    readonly readRoomSentFloor: (trackKey: string) => Promise<ALOutboundRoomSentFloorRow | undefined>;
    /** Each recipient's shared sent-position row, in `recipientPeerIds` order. */
    readonly readSharedPositions: (
        trackKey: string,
        recipientPeerIds: readonly string[]
    ) => Promise<readonly (ALOutboundTrackPositionRow | undefined)[]>;
    readonly listDroppedPositions: (trackKey: string) => Promise<ALOutboundDroppedPositions>;
    readonly readSentMessage: (msgId: string) => Promise<{ readonly msg: ALMessage; } | undefined>;
    /** The recording carrier pair's sent row of a message this WS leg sends: the row a hand-over ended. */
    readonly readHandOverRow: (msgId: string) => Promise<ALStoredOutboundMessage | undefined>;
}

/**
 * The shared-head rows an ordering report moves: each recipient it says the server sent the sequence, as last named
 * on the reported message's track, and that track's room-wide sent position. A report that names dropped audience
 * members also reads the prior the reported message stated for each, the track's dropped positions, which a repeat
 * of the report already wrote, and the recording carrier's row, whose hand-over stamped who may hold the sequence;
 * one that names none reads nothing more.
 */
export async function readALOutboundReportTrackPositions(
    reads: ALOutboundReportTrackReads,
    reported: { readonly report: ALOrderingReportPayload; readonly trackKey: string; }
): Promise<ALOutboundReportTrackPositions> {
    const { report, trackKey } = reported;
    const recipientPeerIds = report.audiencePeerIds.filter((peerId) => !report.droppedPeerIds.includes(peerId));
    const [roomFloor, positions, dropped] = await Promise.all([
        reads.readRoomSentFloor(trackKey),
        reads.readSharedPositions(trackKey, recipientPeerIds),
        readReportDroppedPositions(reads, reported)
    ]);
    const priorSeqByRecipient = Object.fromEntries(
        recipientPeerIds.map((recipientPeerId, index) => [recipientPeerId, positions[index]?.seq ?? 0])
    );
    return { positions: { trackKey, seq: report.seq, priorSeqByRecipient }, roomFloor, dropped };
}

async function readReportDroppedPositions(
    reads: ALOutboundReportTrackReads,
    reported: { readonly report: ALOrderingReportPayload; readonly trackKey: string; }
): Promise<ALOutboundReportDroppedPositions> {
    const { report, trackKey } = reported;
    const droppedPeerIds = report.audiencePeerIds.filter((peerId) => report.droppedPeerIds.includes(peerId));
    if (droppedPeerIds.length === 0) {
        return { statedPriorSeqByRecipient: {}, positions: {}, mayHoldPeerIds: undefined };
    }
    const [sent, positions, handedOver] = await Promise.all([
        reads.readSentMessage(report.msgId),
        reads.listDroppedPositions(trackKey),
        reads.readHandOverRow(report.msgId)
    ]);
    return {
        statedPriorSeqByRecipient: toALOrderingReportStatedPriorSeqs(droppedPeerIds, sent?.msg),
        positions,
        mayHoldPeerIds: handedOver?.mayHoldPeerIds
    };
}

/**
 * The prior the reported message's record stated for each of `peerIds`. Only a handed-over sequence carries the
 * recording carrier's record; a WS leg's own send, or a message no longer held, states none.
 */
function toALOrderingReportStatedPriorSeqs(
    peerIds: readonly string[],
    msg: ALMessage | undefined
): Readonly<Record<string, number>> {
    return Object.fromEntries(peerIds.flatMap((peerId) => {
        const priorSeq = msg === undefined ? undefined : resolveALOrderingPriorSeq(msg, peerId);
        return priorSeq === undefined ? [] : [[peerId, priorSeq] as const];
    }));
}
