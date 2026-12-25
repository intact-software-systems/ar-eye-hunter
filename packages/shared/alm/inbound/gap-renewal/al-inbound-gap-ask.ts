import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALOrderingObservation, ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import type { ALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import type { ALInboundEffectIntent } from '../al-inbound-effect-intent.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';
import {
    computeALInboundWorkEntry,
    toALInboundEffectId,
    type ALInboundDurableEffectWrite
} from '../al-inbound-work-entry.ts';
import { prepareALInboundDurableEffect, type ALInboundEffectFacts } from '../prepare-al-inbound-commit-bundle.ts';

/** One renewed gap request: the NACK and the repair request a receiver sends again for a gap still open. */
export interface ALInboundGapAsk {
    readonly namespace: string;
    readonly trackKey: string;
    /** The range the request is named by: a WS server timer's, or a session gap's. */
    readonly range: ALSeqRange;
    /** What the request asks for. */
    readonly missingRanges: readonly ALSeqRange[];
    /** The track's position when it asks. */
    readonly lastContiguousSeq: number;
    readonly requestNumber: number;
    /** The copy that revealed the gap. */
    readonly message: ALInboundMessageReference;
    readonly traceId: string;
    /** The peer asked (`resolveALInboundGapAskPeerId`). */
    readonly toPeerId: string;
    /** Whether the NACK is signed for its recipient, as the gap NACK of the copy that revealed the gap was. */
    readonly signsForRecipient: boolean;
    readonly carrier: ALDeliveryCarrier;
    readonly expireAtTimestamp: number;
    readonly facts: ALInboundEffectFacts;
}

export interface ResolveALInboundGapAskPeerIdInput {
    /** The peer the gap NACK of the copy that revealed the gap went to. */
    readonly recordedPeerId: string;
    /** That copy, while it is stored. */
    readonly revealing: ALMessage | undefined;
    readonly readUpstreamPeerId: ALInboundMessageRuntime.Dependencies['readUpstreamPeerId'];
    readonly isRoutedPeerReady: ALInboundMessageRuntime.Dependencies['isRoutedPeerReady'];
}

/**
 * The origin itself once the accepted layout links this peer to it, since a direct link is always served; else the
 * recorded peer while this lane still routes over it, so a reshape's overlap asks the relay that still forwards;
 * once it is gone the track's upstream peer, and with none resolvable the recorded peer again.
 */
export function resolveALInboundGapAskPeerId(input: ResolveALInboundGapAskPeerIdInput): string {
    const { revealing, recordedPeerId } = input;
    if (revealing === undefined) {
        return recordedPeerId;
    }
    const upstreamPeerId = input.readUpstreamPeerId(revealing);
    if (upstreamPeerId !== revealing.id.senderId && input.isRoutedPeerReady(revealing, recordedPeerId)) {
        return recordedPeerId;
    }
    return upstreamPeerId ?? recordedPeerId;
}

/** Read again at every ask, since the room's sessions change; with the revealing message gone, the wire limit. */
export function readALInboundGapAskRelayHops(
    revealing: ALMessage | undefined,
    readGapNackRelayHops: ALInboundMessageRuntime.Dependencies['readGapNackRelayHops']
): number {
    return revealing === undefined ? AL_GAP_NACK_RELAY_HOP_LIMIT : readGapNackRelayHops(revealing, []);
}

/** The NACK and the repair request of one ask, built as an admission builds its own; only the NACK may be signed. */
export function computeALInboundGapAskWrites(ask: ALInboundGapAsk): readonly ALInboundDurableEffectWrite[] {
    return [computeControlWrite(ask, 'nack', 0), computeControlWrite(ask, 'repair', 1)];
}

function computeControlWrite(
    ask: ALInboundGapAsk,
    type: 'nack' | 'repair',
    index: number
): ALInboundDurableEffectWrite {
    const { message, range, requestNumber, toPeerId } = ask;
    return computeALInboundWorkEntry({
        namespace: ask.namespace,
        effectId: toALInboundEffectId([
            type,
            message.senderId,
            message.msgId,
            toPeerId,
            'renewal',
            range.from,
            range.to,
            requestNumber
        ]),
        payload: prepareALInboundDurableEffect({
            payload: toAskIntent(ask, type),
            facts: ask.facts,
            traceId: ask.traceId,
            originPeerId: message.senderId,
            index,
            carrier: ask.carrier
        }),
        observedAtMs: ask.facts.observedAtEpochMs,
        expireAtTimestamp: ask.expireAtTimestamp,
        carrier: ask.carrier,
        signsForRecipient: type === 'nack' && ask.signsForRecipient
    });
}

/** An ask names the arrival that revealed the gap, the track's next expected sequence and only what is missing. */
function toAskIntent(ask: ALInboundGapAsk, type: 'nack' | 'repair'): ALInboundEffectIntent['payload'] {
    const ordering: ALOrderingObservation = {
        status: 'gap',
        trackKey: ask.trackKey,
        expectedSeq: ask.lastContiguousSeq + 1,
        lastContiguousSeq: ask.lastContiguousSeq,
        missingRanges: ask.missingRanges,
        releasableSeqs: []
    };
    const request = {
        toPeerId: ask.toPeerId,
        msgId: ask.message.msgId,
        ordering,
        gapRequestNumber: ask.requestNumber
    };
    return type === 'nack'
        ? { kind: 'send-nack', reason: 'gap', ...request }
        : { kind: 'send-repair', reason: 'missing-seq', ...request };
}
