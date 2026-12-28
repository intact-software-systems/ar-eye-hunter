import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { isALControlTypeId } from '../../../al-contracts/al-control-type-ids.ts';
import {
    AL_MESSAGE_RESOURCE_LIMITS,
    computeALMessageEnvelopeBytes
} from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALQosEffectivePolicy } from '../../../al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '../../../al-contracts/al-runtime.ts';
import { toALSendStreamKey } from '../../../al-contracts/publication/to-al-publication-stream-key.ts';
import { toALOrderedTrackRateTrackId } from '../../../alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type { KeyedRateLimiter } from '../../../cache/keyed-rate-limiter.ts';
import type { LatestRepository } from '../../../cache/LatestRepository.ts';
import { Either } from '../../../resilience/Either.ts';
import type { RateLimiter } from '../../../resilience/rate-limiter.ts';
import { resolveWsQueueBoxServerMessageDeadline } from './resolve-ws-queue-box-server-message-deadline.ts';
import { validateWsQueueBoxServerMessageKeys } from './validate-ws-queue-box-server-message-keys.ts';
import {
    toWsQueueBoxServerRateRefusal,
    toWsQueueBoxServerRefillWindowMs,
    WS_QUEUE_BOX_SERVER_HORIZON_REFUSAL,
    type WsQueueBoxServerCapacityRefusal,
    type WsQueueBoxServerSenderCapacityLimits
} from './ws-queue-box-server-capacity-limits.ts';
import type { WsQueueBoxServerSenderTracks } from './ws-queue-box-server-sender-tracks.ts';

/** The sender gate's state this decision reads, at an instant; reading it spends nothing. */
export interface WsQueueBoxServerSendCapacityReading {
    readonly sendRate: Pick<RateLimiter, 'computeWaitMsAt'>;
    readonly sendBytes: Pick<RateLimiter, 'computeWaitMsAt'>;
    readonly streamSendRate: Pick<KeyedRateLimiter, 'computeWaitMsAt' | 'hasSlotAt'>;
    readonly streamSendBytes: Pick<KeyedRateLimiter, 'computeWaitMsAt' | 'hasSlotAt'>;
    readonly tracks: Pick<WsQueueBoxServerSenderTracks, 'isHeldAt' | 'getCountAt'>;
    readonly trackSendRate: Pick<KeyedRateLimiter, 'computeWaitMsAt' | 'hasSlotAt'>;
    /** The rate track each message id was charged to, by id, until the deadline it was charged with. */
    readonly chargedTrackRateKeys: Pick<LatestRepository<string, string>, 'readAt'>;
}

export interface WsQueueBoxServerSendAdmissionInput {
    readonly limits: WsQueueBoxServerSenderCapacityLimits;
    readonly message: ALMessage;
    readonly effective: ALQosEffectivePolicy;
    /** The connection's proven peer id: the track and ledger keys use it, never the frame's claimed sender id. */
    readonly connectionPeerId: string;
    readonly nowEpochMs: number;
    readonly durableEffectTtlMs: number;
    /** The injected judgement of an RTC signal, of any size: it is in no store, and the connection gate bounds it. */
    readonly isExemptSignal: (message: ALMessage) => boolean;
    readonly reading: WsQueueBoxServerSendCapacityReading;
}

/**
 * The buckets a data message spends, whole: `stream`, its stream's floor; `session`, the session's buckets, since the
 * floor is short; `floorless`, the session's buckets, since other streams hold every floor.
 */
export type WsQueueBoxServerSendPath = 'stream' | 'session' | 'floorless';

/** What the gate's owner charges: nothing for a control or an exempt signal; for a data message, its cost. */
export type WsQueueBoxServerSendAdmission =
    | { readonly kind: 'control'; }
    | { readonly kind: 'exempt-signal'; readonly deadlineAtMs: number; }
    | {
        readonly kind: 'data';
        readonly envelopeBytes: number;
        readonly deadlineAtMs: number;
        /** The track the message opens or continues; `undefined` for a message that names no ordered sequence. */
        readonly trackKey: string | undefined;
        readonly streamKey: string;
        readonly path: WsQueueBoxServerSendPath;
        /**
         * The rate track the send spends one token of, keyed as the browser's own check keys it (its sender, room and
         * ordering key); `undefined` when it names no track, or is a copy of an id already charged to that same track
         * and not yet past that charge's deadline, which its first copy paid, as the browser charges a message once.
         */
        readonly trackRateKey: string | undefined;
    };

/**
 * The sender gate's decision on a decoded message, by what it costs and never by its label: a control passes; a
 * signal the injected predicate accepts and that names no `ordering` section is judged by the id rule and its own
 * horizon; every other message is data, judged by the id rule, its horizon, the send buckets of its path, the
 * tracks and its track's rate. The ledger, which decides and charges in one call, is the owner's last check.
 */
export function computeWsQueueBoxServerSendAdmission(
    input: WsQueueBoxServerSendAdmissionInput
): Either<WsQueueBoxServerCapacityRefusal, WsQueueBoxServerSendAdmission> {
    const { message, limits } = input;
    if (isALControlTypeId(message.payload.typeId)) {
        return Either.ofRight({ kind: 'control' });
    }
    const keyRefusal = validateWsQueueBoxServerMessageKeys(message, limits.idCharacters)[0];
    if (keyRefusal !== undefined) {
        return Either.ofLeft(keyRefusal);
    }
    const exempt = input.isExemptSignal(message) && message.ordering === undefined;
    const deadlineAtMs = resolveWsQueueBoxServerMessageDeadline(input);
    // A deadline past the date range resolves to `Infinity`, so it is refused here before anything dates it.
    if (deadlineAtMs > input.nowEpochMs + (exempt ? limits.signalHorizonMs : limits.dataHorizonMs)) {
        return Either.ofLeft(WS_QUEUE_BOX_SERVER_HORIZON_REFUSAL);
    }
    return exempt ? Either.ofRight({ kind: 'exempt-signal', deadlineAtMs }) : computeDataAdmission(input, deadlineAtMs);
}

function computeDataAdmission(
    input: WsQueueBoxServerSendAdmissionInput,
    deadlineAtMs: number
): Either<WsQueueBoxServerCapacityRefusal, WsQueueBoxServerSendAdmission> {
    const { message } = input;
    const envelopeBytes = computeALMessageEnvelopeBytes(message).right ?? AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes;
    const proven = { ...message, id: { ...message.id, senderId: input.connectionPeerId } };
    const trackKey = toALOrderingTrackKey(proven);
    const streamKey = toALSendStreamKey(message);
    return computeSendPath(input, streamKey, envelopeBytes).flatMap<
        WsQueueBoxServerCapacityRefusal,
        WsQueueBoxServerSendAdmission
    >(
        (refusal) => Either.ofLeft(refusal),
        (path) => {
            const trackRefusal = computeTrackRefusal(input, trackKey);
            if (trackRefusal !== undefined) {
                return Either.ofLeft(trackRefusal);
            }
            const trackRateKey = resolveTrackRateKey(input, trackKey === undefined ? undefined : proven);
            const trackRateRefusal = trackRateKey === undefined
                ? undefined
                : computeTrackRateRefusal(input, trackRateKey);
            return trackRateRefusal === undefined
                ? Either.ofRight({ kind: 'data', envelopeBytes, deadlineAtMs, trackKey, streamKey, path, trackRateKey })
                : Either.ofLeft(trackRateRefusal);
        }
    );
}

/**
 * The stream's floor when both its buckets hold the send, else the session's buckets when both of those do. A refusal
 * names the session bucket that is short, and the shorter of its wait and the floor's.
 */
function computeSendPath(
    input: WsQueueBoxServerSendAdmissionInput,
    streamKey: string,
    envelopeBytes: number
): Either<WsQueueBoxServerCapacityRefusal, WsQueueBoxServerSendPath> {
    const { reading, nowEpochMs } = input;
    const holdsFloor = reading.streamSendRate.hasSlotAt(streamKey, nowEpochMs) &&
        reading.streamSendBytes.hasSlotAt(streamKey, nowEpochMs);
    const floorWaitMs = holdsFloor
        ? Math.max(
            reading.streamSendRate.computeWaitMsAt(streamKey, nowEpochMs, 1),
            reading.streamSendBytes.computeWaitMsAt(streamKey, nowEpochMs, envelopeBytes)
        )
        : Number.POSITIVE_INFINITY;
    if (floorWaitMs === 0) {
        return Either.ofRight('stream');
    }
    const refusal = toWsQueueBoxServerRateRefusal({
        limit: 'send-rate',
        tokens: 1,
        waitMs: Math.min(reading.sendRate.computeWaitMsAt(nowEpochMs, 1), floorWaitMs)
    }) ?? toWsQueueBoxServerRateRefusal({
        limit: 'send-bytes',
        tokens: envelopeBytes,
        waitMs: Math.min(reading.sendBytes.computeWaitMsAt(nowEpochMs, envelopeBytes), floorWaitMs)
    });
    return refusal === undefined ? Either.ofRight(holdsFloor ? 'session' : 'floorless') : Either.ofLeft(refusal);
}

function computeTrackRefusal(
    input: WsQueueBoxServerSendAdmissionInput,
    trackKey: string | undefined
): WsQueueBoxServerCapacityRefusal | undefined {
    const { tracks } = input.reading;
    const opensTrack = trackKey !== undefined && !tracks.isHeldAt(trackKey, input.nowEpochMs);
    const heldTracks = tracks.getCountAt(input.nowEpochMs);
    return opensTrack && heldTracks >= input.limits.tracks
        ? {
            code: 'capacity',
            limit: 'tracks',
            message: `The sender holds ${heldTracks} ordering tracks, its limit, and the message opens another.`
        }
        : undefined;
}

/**
 * The rate track an ordered send is charged to, keyed as the browser's own check keys it; none for a send that names
 * no track, or a copy of an id charged to the same track, which its first copy paid. A copy that names another track
 * is charged to it: else a client could offer each id first on a spare track, where the store refuses it behind the
 * gate, and then store it on one track past that track's rate.
 */
function resolveTrackRateKey(
    input: WsQueueBoxServerSendAdmissionInput,
    provenOrderedMessage: ALMessage | undefined
): string | undefined {
    const trackRateKey = provenOrderedMessage === undefined
        ? undefined
        : toALOrderedTrackRateTrackId(provenOrderedMessage);
    return trackRateKey === input.reading.chargedTrackRateKeys.readAt(input.message.id.msgId, input.nowEpochMs)
        ? undefined
        : trackRateKey;
}

/**
 * A send whose rate track's bucket does not hold a token now is refused `track-rate`. So is one whose rate track holds
 * no bucket while `tracks` others do: every bucket refills, and frees its slot, within one refill window.
 */
function computeTrackRateRefusal(
    input: WsQueueBoxServerSendAdmissionInput,
    trackRateKey: string
): WsQueueBoxServerCapacityRefusal | undefined {
    const { trackSendRate } = input.reading;
    return toWsQueueBoxServerRateRefusal({
        limit: 'track-rate',
        tokens: 1,
        waitMs: trackSendRate.hasSlotAt(trackRateKey, input.nowEpochMs)
            ? trackSendRate.computeWaitMsAt(trackRateKey, input.nowEpochMs, 1)
            : toWsQueueBoxServerRefillWindowMs(input.limits.trackSendRate)
    });
}
