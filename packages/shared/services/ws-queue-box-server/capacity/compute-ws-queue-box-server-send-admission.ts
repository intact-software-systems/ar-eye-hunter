import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { isALControlTypeId } from '../../../al-contracts/al-control-type-ids.ts';
import {
    AL_MESSAGE_RESOURCE_LIMITS,
    computeALMessageEnvelopeBytes
} from '../../../al-contracts/al-message-resource-limits.ts';
import type { ALQosEffectivePolicy } from '../../../al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '../../../al-contracts/al-runtime.ts';
import { toALDedupKey } from '../../../al-contracts/normalize-al-qos-policy.ts';
import { Either } from '../../../resilience/Either.ts';
import type { RateLimiter } from '../../../resilience/rate-limiter.ts';
import { resolveWsQueueBoxServerMessageDeadline } from './resolve-ws-queue-box-server-message-deadline.ts';
import { validateWsQueueBoxServerMessageKeys } from './validate-ws-queue-box-server-message-keys.ts';
import {
    computeWsQueueBoxServerRateRefusal,
    toWsQueueBoxServerHorizonRefusal,
    type WsQueueBoxServerCapacityHorizonRefusal,
    type WsQueueBoxServerCapacityRefusal,
    type WsQueueBoxServerSenderCapacityLimits
} from './ws-queue-box-server-capacity-limits.ts';
import type { WsQueueBoxServerSenderTracks } from './ws-queue-box-server-sender-tracks.ts';

/** The sender gate's state this decision reads, at an instant; reading it spends nothing. */
export interface WsQueueBoxServerSendCapacityReading {
    readonly sendRate: Pick<RateLimiter, 'computeWaitMsAt'>;
    readonly sendBytes: Pick<RateLimiter, 'computeWaitMsAt'>;
    readonly tracks: Pick<WsQueueBoxServerSenderTracks, 'isHeldAt' | 'getCountAt'>;
}

export interface WsQueueBoxServerSendAdmissionInput {
    readonly limits: WsQueueBoxServerSenderCapacityLimits;
    readonly message: ALMessage;
    readonly effective: ALQosEffectivePolicy;
    /** The connection's proven peer id: the track and ledger keys use it, never the frame's claimed sender id. */
    readonly connectionPeerId: string;
    readonly nowEpochMs: number;
    readonly durableEffectTtlMs: number;
    /** The injected judgement of a relay-only signal: best-effort, acknowledged by no one, small. */
    readonly isExemptSignal: (message: ALMessage) => boolean;
    readonly reading: WsQueueBoxServerSendCapacityReading;
}

/** What the gate's owner charges: nothing for a control or an exempt signal; for a data message, its cost. */
export type WsQueueBoxServerSendAdmission =
    | { readonly kind: 'control'; }
    | { readonly kind: 'exempt-signal'; readonly deadlineAtMs: number; }
    | {
        readonly kind: 'data';
        /**
         * The copy the ledger counts once. Under identity dedup: the id, the dedup key, the resolved deadline and the
         * envelope bytes. The admission may store a later copy of the id again, after a dedup window that a missing
         * deadline left short, or after a check past the gate refused the charged copy, and it replaces that id's
         * rows. A copy with the same four stores no more bytes than the charge covers, and with a named deadline for
         * no longer; any other is charged as new. A copy that names no deadline resolves a later one each time, and
         * its rows may outlive its charge by the bounded gap `resolveWsQueueBoxServerMessageDeadline` states.
         * `undefined` under `semantic-key` dedup, whose dedup row lives only the sender's window, after which the
         * admission takes any copy as a new message: each is charged.
         */
        readonly ledgerKey: string | undefined;
        readonly envelopeBytes: number;
        readonly deadlineAtMs: number;
        /** The track the message opens or continues; `undefined` for a message that names no ordered sequence. */
        readonly trackKey: string | undefined;
    };

/**
 * The sender gate's decision on a decoded message, by what it costs and never by its label: a control passes; a
 * signal the injected predicate accepts and that names no `ordering` section is judged by the id rule and its own
 * horizon; every other message is data, judged by the id rule, its horizon, both send buckets and the tracks. The
 * ledger, which decides and charges in one call, is the owner's last check.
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
    const horizonRefusal = computeHorizonRefusal(
        deadlineAtMs,
        input.nowEpochMs + (exempt ? limits.signalHorizonMs : limits.dataHorizonMs)
    );
    if (horizonRefusal !== undefined) {
        return Either.ofLeft(horizonRefusal);
    }
    return exempt ? Either.ofRight({ kind: 'exempt-signal', deadlineAtMs }) : computeDataAdmission(input, deadlineAtMs);
}

/** A deadline past the date range resolves to `Infinity`, so it is refused here before anything dates it. */
function computeHorizonRefusal(
    deadlineAtMs: number,
    horizonAtMs: number
): WsQueueBoxServerCapacityHorizonRefusal | undefined {
    return deadlineAtMs <= horizonAtMs ? undefined : toWsQueueBoxServerHorizonRefusal(horizonAtMs);
}

function computeDataAdmission(
    input: WsQueueBoxServerSendAdmissionInput,
    deadlineAtMs: number
): Either<WsQueueBoxServerCapacityRefusal, WsQueueBoxServerSendAdmission> {
    const { message, reading, nowEpochMs } = input;
    const envelopeBytes = computeALMessageEnvelopeBytes(message).right ?? AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes;
    const proven = { ...message, id: { ...message.id, senderId: input.connectionPeerId } };
    const ledgerKey = input.effective.dedup.algo === 'semantic-key'
        ? undefined
        : JSON.stringify([message.id.msgId, toALDedupKey(proven, input.effective), deadlineAtMs, envelopeBytes]);
    const trackKey = toALOrderingTrackKey(proven);
    const refusal =
        computeWsQueueBoxServerRateRefusal({ limit: 'send-rate', bucket: reading.sendRate, tokens: 1, nowEpochMs }) ??
            computeWsQueueBoxServerRateRefusal({
                limit: 'send-bytes',
                bucket: reading.sendBytes,
                tokens: envelopeBytes,
                nowEpochMs
            }) ??
            computeTrackRefusal(input, trackKey);
    return refusal === undefined
        ? Either.ofRight({ kind: 'data', ledgerKey, envelopeBytes, deadlineAtMs, trackKey })
        : Either.ofLeft(refusal);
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
