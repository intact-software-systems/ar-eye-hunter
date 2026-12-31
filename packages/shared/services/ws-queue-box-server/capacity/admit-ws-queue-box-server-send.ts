import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { resolveALInboundStoreDurability } from '../../../alm/inbound/lane/resolve-al-inbound-store-durability.ts';
import { ALVolatileSessionBudget } from '../../../alm/volatile-budget/al-volatile-session-budget.ts';
import { KeyedRateLimiter } from '../../../cache/keyed-rate-limiter.ts';
import { LatestRepository } from '../../../cache/LatestRepository.ts';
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
    toWsQueueBoxServerRefillWindowMs,
    WS_QUEUE_BOX_SERVER_HORIZON_REFUSAL,
    type WsQueueBoxServerCapacityRate,
    type WsQueueBoxServerCapacityRefusal,
    type WsQueueBoxServerSenderCapacityLimits
} from './ws-queue-box-server-capacity-limits.ts';
import { WsQueueBoxServerSenderTracks } from './ws-queue-box-server-sender-tracks.ts';

/**
 * One sender session's gate state: its two shared send buckets, its streams' floors, its ledger of live messages, its
 * tracks and their rates.
 */
export interface WsQueueBoxServerSenderCapacityState extends WsQueueBoxServerSendCapacityReading {
    readonly sendRate: RateLimiter;
    readonly sendBytes: RateLimiter;
    readonly streamSendRate: KeyedRateLimiter;
    readonly streamSendBytes: KeyedRateLimiter;
    readonly tracks: WsQueueBoxServerSenderTracks;
    /**
     * One bucket per rate track (sender, room and ordering key, as the browser's own check), held from its spend until
     * it refills, at most `tracks` at once.
     */
    readonly trackSendRate: KeyedRateLimiter;
    /**
     * Each charged id's rate track, until the deadline the ledger charged it with, so an entry expires no later than
     * the ledger releases its id; a later charge sweeps the expired ones, at most twice in 5 s, and an idle sender's
     * state, which the ledger empties first, is dropped with it. A copy that raises the ledger's deadline keeps the
     * first one here: past it, a later copy is charged again, as a new message would be.
     */
    readonly chargedTrackRateKeys: LatestRepository<string, string>;
    /** The existing session ledger, the sender's own: it counts each message id once, until its charged deadline. */
    readonly ledger: ALVolatileSessionBudget;
    /** The deadline of each message that waits for its room, by the row that keeps it: it holds its place until then. */
    readonly waitingDeadlineAtMsByRowKey: Map<string, number>;
}

/**
 * How many messages of one sender may wait for their room at once; it bounds the work the server does for them. Few are
 * needed: the server reads the room's current view for every message, so a version a page has seen is not ahead of it.
 */
const MAX_MESSAGES_WAITING_FOR_ROOM = 4;

export interface WsQueueBoxServerSendAdmitInput extends Omit<WsQueueBoxServerSendAdmissionInput, 'reading'> {
    /** Whether the message is kept until its room has caught up with it. */
    readonly waitsForRoom: boolean;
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
        streamSendRate: createKeyedRateLimiter(limits.streamSendRate, limits.streams),
        streamSendBytes: createKeyedRateLimiter(limits.streamSendBytes, limits.streams),
        ledger: new ALVolatileSessionBudget({
            maxAdmissions: limits.liveMessages,
            maxBytes: limits.liveBytes,
            maxAgeMs: limits.dataHorizonMs,
            maxTracks: limits.tracks
        }),
        tracks: new WsQueueBoxServerSenderTracks(trackHoldMs),
        trackSendRate: createKeyedRateLimiter(limits.trackSendRate, limits.tracks),
        chargedTrackRateKeys: new LatestRepository<string, string>(),
        waitingDeadlineAtMsByRowKey: new Map()
    };
}

/**
 * The sender gate as one synchronous decision: every check first, the ledger's last because it charges as it
 * decides, then the spend of the two send buckets of the admission's path, the hold of the track and the spend of its
 * rate. A refused message spends nothing, so a sender whose client offers it again recovers.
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
    const waitingRefusal = computeWaitingRefusal(input);
    if (waitingRefusal !== undefined) {
        return Either.ofLeft(waitingRefusal);
    }
    const charged = state.ledger.tryCharge({
        msgId: input.message.id.msgId,
        bytes: admission.envelopeBytes,
        deadlineAtMs: admission.deadlineAtMs,
        nowMs: nowEpochMs,
        trackKey: undefined
    });
    if (charged.left !== undefined) {
        return Either.ofLeft(toLedgerRefusal(charged.left));
    }
    if (input.waitsForRoom) {
        holdWaitingMessage(input, admission.deadlineAtMs);
    }
    // The compute read the path's buckets at this instant in this turn, with no `await` since, so both spends succeed.
    if (admission.path === 'stream') {
        state.streamSendRate.allowAt(admission.streamKey, nowEpochMs, 1);
        state.streamSendBytes.allowAt(admission.streamKey, nowEpochMs, admission.envelopeBytes);
    }
    else {
        state.sendRate.allowAt(nowEpochMs);
        state.sendBytes.allowAt(nowEpochMs, admission.envelopeBytes);
    }
    if (admission.trackKey !== undefined) {
        state.tracks.hold(admission.trackKey, nowEpochMs);
    }
    if (admission.trackRateKey !== undefined) {
        state.trackSendRate.allowAt(admission.trackRateKey, nowEpochMs, 1);
        state.chargedTrackRateKeys.acceptAt({
            key: input.message.id.msgId,
            value: admission.trackRateKey,
            nowEpochMs,
            expireAtEpochMs: admission.deadlineAtMs
        });
    }
    return decision;
}

/** A copy of a message that already waits in the same store takes no further place. */
function computeWaitingRefusal(input: WsQueueBoxServerSendAdmitInput): WsQueueBoxServerCapacityRefusal | undefined {
    if (!input.waitsForRoom) {
        return undefined;
    }
    const rowKey = toWaitingRowKey(input.message);
    const waiting = [...input.state.waitingDeadlineAtMsByRowKey]
        .filter(([heldRowKey, deadlineAtMs]) => heldRowKey !== rowKey && deadlineAtMs > input.nowEpochMs);
    return waiting.length < MAX_MESSAGES_WAITING_FOR_ROOM ? undefined : {
        code: 'capacity',
        limit: 'live-messages',
        message: `The sender has ${waiting.length} messages that wait for their room, its limit.`
    };
}

/** A copy never shortens the hold: the row its first copy wrote waits until that copy's deadline. */
function holdWaitingMessage(input: WsQueueBoxServerSendAdmitInput, deadlineAtMs: number): void {
    const { waitingDeadlineAtMsByRowKey: waiting } = input.state;
    for (const [heldRowKey, heldUntilMs] of waiting) {
        if (heldUntilMs <= input.nowEpochMs) {
            waiting.delete(heldRowKey);
        }
    }
    const rowKey = toWaitingRowKey(input.message);
    waiting.set(rowKey, Math.max(deadlineAtMs, waiting.get(rowKey) ?? deadlineAtMs));
}

/** The inbound runtime keeps one row for each message id in each of its stores. */
function toWaitingRowKey(message: ALMessage): string {
    return `${resolveALInboundStoreDurability(message)}:${message.id.msgId}`;
}

function createKeyedRateLimiter(rate: WsQueueBoxServerCapacityRate, maxKeys: number): KeyedRateLimiter {
    return new KeyedRateLimiter({
        refillWindowMs: toWsQueueBoxServerRefillWindowMs(rate),
        burst: rate.burst,
        maxKeys
    });
}

/** The ledger holds no track and its age equals the data horizon, so only its count and bytes can refuse here. */
function toLedgerRefusal(refusal: ALVolatileSessionBudget.Refusal): WsQueueBoxServerCapacityRefusal {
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
            return WS_QUEUE_BOX_SERVER_HORIZON_REFUSAL;
    }
}
