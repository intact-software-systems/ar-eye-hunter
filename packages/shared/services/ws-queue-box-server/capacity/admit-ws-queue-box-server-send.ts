import { ALVolatileSessionBudget } from '../../../alm/volatile-budget/al-volatile-session-budget.ts';
import { Either } from '../../../resilience/Either.ts';
import type { RateLimiter } from '../../../resilience/rate-limiter.ts';
import {
    computeWsQueueBoxServerSendAdmission,
    type WsQueueBoxServerSendAdmission,
    type WsQueueBoxServerSendAdmissionInput,
    type WsQueueBoxServerSendCapacityReading
} from './compute-ws-queue-box-server-send-admission.ts';
import {
    createWsQueueBoxServerRateLimiter,
    toWsQueueBoxServerHorizonRefusal,
    type WsQueueBoxServerCapacityRefusal,
    type WsQueueBoxServerSenderCapacityLimits
} from './ws-queue-box-server-capacity-limits.ts';
import { WsQueueBoxServerSenderTracks } from './ws-queue-box-server-sender-tracks.ts';

/** One sender session's gate state: its two send buckets, its ledger of live messages and its tracks. */
export interface WsQueueBoxServerSenderCapacityState extends WsQueueBoxServerSendCapacityReading {
    readonly sendRate: RateLimiter;
    readonly sendBytes: RateLimiter;
    readonly tracks: WsQueueBoxServerSenderTracks;
    /** The existing session ledger, the sender's own: it counts each message id once, until its charged deadline. */
    readonly ledger: ALVolatileSessionBudget;
}

export interface WsQueueBoxServerSendAdmitInput extends Omit<WsQueueBoxServerSendAdmissionInput, 'reading'> {
    readonly state: WsQueueBoxServerSenderCapacityState;
}

/** `trackHoldMs` is how long the server's stores keep a track after its last message: the ordering TTL. */
export function createWsQueueBoxServerSenderCapacityState(
    limits: WsQueueBoxServerSenderCapacityLimits,
    trackHoldMs: number,
    createdAtMs: number
): WsQueueBoxServerSenderCapacityState {
    return {
        sendRate: createWsQueueBoxServerRateLimiter(limits.sendRate, createdAtMs),
        sendBytes: createWsQueueBoxServerRateLimiter(limits.sendBytes, createdAtMs),
        ledger: new ALVolatileSessionBudget({
            maxAdmissions: limits.liveMessages,
            maxBytes: limits.liveBytes,
            maxAgeMs: limits.dataHorizonMs,
            maxTracks: limits.tracks
        }),
        tracks: new WsQueueBoxServerSenderTracks(trackHoldMs)
    };
}

/**
 * The sender gate as one synchronous decision: every check first, the ledger's last because it charges as it
 * decides, then the spend of both send buckets and the hold of the track. A refused message spends nothing, so a
 * sender whose client offers it again recovers.
 *
 * The ledger keys a copy by its message id alone, since it is the proven sender's own: the admission answers any
 * copy of a live id and sender as a duplicate whatever dedup key, deadline or size it names, and stores nothing for
 * it. A copy that claims another sender id never reaches the gate: the authority's origin check refuses it first. A
 * copy the gate charged may be refused past it without being stored, and a later copy of that id stored instead, so a
 * copy of a charged id raises the charge to its larger bytes and later deadline, under the age and byte bounds; one no
 * larger and no longer-lived spends the buckets and not the ledger.
 */
export function admitWsQueueBoxServerSend(
    input: WsQueueBoxServerSendAdmitInput
): Either<WsQueueBoxServerCapacityRefusal, WsQueueBoxServerSendAdmission> {
    const { state, nowEpochMs } = input;
    const decision = computeWsQueueBoxServerSendAdmission({ ...input, reading: state });
    const admission = decision.right;
    if (admission === undefined || admission.kind !== 'data') {
        return decision;
    }
    const charged = state.ledger.tryCharge({
        msgId: input.message.id.msgId,
        bytes: admission.envelopeBytes,
        deadlineAtMs: admission.deadlineAtMs,
        nowMs: nowEpochMs,
        trackKey: undefined
    });
    if (charged.left !== undefined) {
        return Either.ofLeft(toLedgerRefusal(charged.left, input));
    }
    // The compute read both buckets at this instant in this turn, with no `await` since, so both spends succeed.
    state.sendRate.allowAt(nowEpochMs);
    state.sendBytes.allowAt(nowEpochMs, admission.envelopeBytes);
    if (admission.trackKey !== undefined) {
        state.tracks.hold(admission.trackKey, nowEpochMs);
    }
    return decision;
}

/** The ledger holds no track and its age equals the data horizon, so only its count and bytes can refuse here. */
function toLedgerRefusal(
    refusal: ALVolatileSessionBudget.Refusal,
    input: WsQueueBoxServerSendAdmitInput
): WsQueueBoxServerCapacityRefusal {
    const { usage, limits } = refusal;
    switch (refusal.limit) {
        case 'admissions':
            return {
                code: 'capacity',
                limit: 'live-messages',
                message: `The sender holds ${usage.admissions} live messages, its limit of ${limits.maxAdmissions}.`
            };
        case 'bytes':
            return {
                code: 'capacity',
                limit: 'live-bytes',
                message:
                    `The message passes the sender's ${limits.maxBytes} live bytes, of which ${usage.bytes} are held.`
            };
        case 'tracks':
            return { code: 'capacity', limit: 'tracks', message: `The sender holds ${usage.tracks} ordering tracks.` };
        case 'age':
            return toWsQueueBoxServerHorizonRefusal(input.nowEpochMs + limits.maxAgeMs);
    }
}
