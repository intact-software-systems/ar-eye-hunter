import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type {
    ALDeliveryAttempt,
    ALDeliveryFallbackReason,
    ALDeliverySettlement
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import {
    isALDeliveryFallbackPastDeadline,
    resolveALDeliveryAttemptsFallbackTrigger,
    resolveALDeliveryFallbackTrigger
} from '@shared/alm/delivery/resolve-al-delivery-fallback-trigger.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

/**
 * The longest a receiver holds a gap before it gives the missing sequences up (D713): the renewal intervals at their
 * widest stretch, 10.5 s. A track task that holds its track longer no longer holds the sends behind it, so one that
 * never settles stops nothing. It loses its right to write WS with its turn: the sends behind it were queued, not sent,
 * so no receiver holds a gap for its lower sequence, and once one of them reaches WS first the server drops that lower
 * sequence as stale.
 */
const TRACK_TASK_MAX_HOLD_MS = AL_MESSAGE_RESOURCE_LIMITS.gapRenewalIntervalsMs.reduce((sum, ms) => sum + ms, 0) *
    AL_MESSAGE_RESOURCE_LIMITS.gapRenewalMaxStretch;

/**
 * The admitted RTC leg of an `rtc-with-ws-fallback` send: what a hand-over needs, and the dispatch's own
 * admission of the message on WS, so the dispatch stays the one place that admits (Q2).
 */
export interface BrowserMessageFallbackCandidate {
    /** The envelope the RTC admission returned: its deadline travels to WS unchanged, its audience whole or in part (D1440). */
    readonly message: ALMessage;
    /** The middleware whose RTC owner hands the message over. */
    readonly context: ApiMiddleware;
    /**
     * Admits `message` on WS with `canFallback: false` in the epoch the first leg captured, inside the hand-over task's
     * turn on its track; a turn that no longer holds the track admits nothing and fails the leg. Never rejects.
     */
    readonly readmit: (turn: KeyedSerialRuns.Turn) => Promise<void>;
}

/**
 * One watched RTC leg. `watching` counts the consecutive `not-ready` attempts on it; `handing-over` waits in its track's
 * order for its hand-over, and any WS first admission of the track that runs before that hand-over takes it. Its
 * `fallback` is recorded once it is taken: until then a receipt over RTC still settles the message.
 */
type BrowserMessageFallbackWatch =
    | Readonly<{ state: 'watching'; candidate: BrowserMessageFallbackCandidate; notReadyRun: number; }>
    | Readonly<{ state: 'handing-over'; candidate: BrowserMessageFallbackCandidate; fallback: ALDeliverySettlement; }>;

/** Why a watched leg was handed to WS, as its `carrier-fallback` states it. */
interface BrowserMessageFallbackCause {
    readonly reason: ALDeliveryFallbackReason;
    readonly detail: string;
}

/** The turn of a message on no ordering track: nothing waits behind it, so it never lets anything by. */
const UNORDERED_TURN: KeyedSerialRuns.Turn = { holdsKey: () => true };

/** A lower leg handed over because a later sequence of its track went to WS (ruling 9). */
const TRACK_ORDER_FALLBACK: BrowserMessageFallbackCause = {
    reason: 'track-order',
    detail: 'A later sequence of its ordering track went to WS; this one was handed over before it.'
};

export namespace BrowserMessageFallbackController {
    /** What the registry records for one settlement, and the leg, if any, whose hand-over it then runs in its track's order. */
    export interface Recorded {
        readonly settlements: readonly ALDeliverySettlement[];
        readonly handOver: BrowserMessageFallbackCandidate | undefined;
    }

    /** Legs a hand-over takes, ascending by sequence, and the `carrier-fallback` the registry records for each. */
    export interface Take {
        readonly candidates: readonly BrowserMessageFallbackCandidate[];
        readonly settlements: readonly ALDeliverySettlement[];
    }
}

/**
 * Post-admission fallback for `rtc-with-ws-fallback` (D56). The registry hands it every settlement it
 * records; on a declared retryable outcome of a watched RTC leg inside the unchanged deadline it hands the
 * message to WS once: the RTC owner ends its own work without a `cancelled`, and the dispatch admits the
 * message on WS. A stored message a reload or a reconnect resumed is watched once its page owns the session's durable
 * work, with a WS re-admission rebuilt from its stored envelope (P4, D1493).
 *
 * The WS pair admits an ordering track's sequences in ascending order (ruling 9): the WS server reads a sequence
 * that overtook a lower one as that one's omission and drops the lower one as stale. So the track's WS work runs one
 * task at a time (`runInTrackOrder`): a fallback send's first RTC leg with its admission-time fallback, every other WS
 * first admission, and each hand-over. Whichever of them sends a sequence to WS first takes every lower leg of the
 * track it finds -- handing over, or watched inside its deadline -- and hands them over before it, ascending, each with
 * its own `carrier-fallback`; a leg it cannot judge it lets go. A task holds its track at most
 * `TRACK_TASK_MAX_HOLD_MS`, so a hand-over or admission that never settles stops nothing behind it; a task past it
 * writes nothing more to WS (its turn, read just before each WS admission), and a leg it still had to admit there fails.
 * A WS admission already in its commit when the bound passes cannot be called back, and may land behind a later one.
 */
export class BrowserMessageFallbackController {
    private readonly watches = new Map<string, BrowserMessageFallbackWatch>();
    private readonly trackRuns: KeyedSerialRuns<string>;

    constructor(timers: Timers) {
        this.trackRuns = new KeyedSerialRuns({ timers, maxHoldMs: TRACK_TASK_MAX_HOLD_MS });
    }

    /**
     * The first registration of a msgId wins: a fallback re-sends the same message. Answers the leg to hand over when
     * the attempts it already `settled` are enough.
     */
    watch(
        candidate: BrowserMessageFallbackCandidate,
        settled: readonly ALDeliveryAttempt[]
    ): BrowserMessageFallbackCandidate | undefined {
        const msgId = candidate.message.id.msgId;
        if (this.watches.has(msgId)) {
            return undefined;
        }
        const trigger = resolveALDeliveryAttemptsFallbackTrigger(settled, 'rtc');
        const notReadyRun = trigger.kind === 'continue' ? trigger.notReadyRun : 0;
        const watch = { state: 'watching', candidate, notReadyRun } as const;
        this.watches.set(msgId, watch);
        return trigger.kind === 'fall-back' ? this.startHandOver(watch, trigger) : undefined;
    }

    /**
     * Moves a watch an ended connection left behind to `candidate`, whose connection took the send over, and answers the
     * leg to hand over when its hand-over was still waiting at the end. A send without such a watch is left alone.
     */
    resume(candidate: BrowserMessageFallbackCandidate): BrowserMessageFallbackCandidate | undefined {
        const msgId = candidate.message.id.msgId;
        const watch = this.watches.get(msgId);
        if (watch === undefined || watch.candidate.context === candidate.context) {
            return undefined;
        }
        this.watches.set(msgId, { ...watch, candidate });
        return watch.state === 'handing-over' ? candidate : undefined;
    }

    release(msgId: string): void {
        this.watches.delete(msgId);
    }

    /** Runs `task` after every task of the track given before it; a message on no track runs at once. */
    async runInTrackOrder<T>(
        trackKey: string | undefined,
        task: (turn: KeyedSerialRuns.Turn) => Promise<T>
    ): Promise<T> {
        return trackKey === undefined ? await task(UNORDERED_TURN) : await this.trackRuns.run(trackKey, task);
    }

    /**
     * Takes the legs of the track up to `throughSeq`, ascending, each with its `carrier-fallback`: every one handing
     * over, and every one watched inside its deadline (`track-order`). A watched leg past its deadline, or one no clock
     * reading can judge, leaves the watches: it stays on RTC to its own end and never reaches WS behind a later
     * sequence, while a hand-over without a judged deadline would fail its WS admission anyway. So does a leg of an
     * ended connection that this one has not taken over (`resume`): its hand-over could write nothing. The caller runs
     * in the track's order and hands the taken legs over (`writeHandOvers`).
     */
    takeTrack(trackKey: string, throughSeq: number, context: ApiMiddleware): BrowserMessageFallbackController.Take {
        const atMs = readFallbackAtMs(context);
        const legs = [...this.watches.values()]
            .filter(({ candidate }) =>
                toALOrderingTrackKey(candidate.message) === trackKey && toLegSeq(candidate) <= throughSeq
            )
            .toSorted((left, right) => toLegSeq(left.candidate) - toLegSeq(right.candidate));
        const taken = legs.filter((watch) =>
            watch.candidate.context === context &&
            (watch.state === 'handing-over' || isInsideDeadline(watch.candidate, atMs))
        );
        for (const { candidate } of legs) {
            this.watches.delete(candidate.message.id.msgId);
        }
        return {
            candidates: taken.map(({ candidate }) => candidate),
            settlements: taken.flatMap((watch) =>
                watch.state === 'handing-over'
                    ? [watch.fallback]
                    : atMs === undefined
                    ? []
                    : [toCarrierFallback(watch.candidate, atMs, TRACK_ORDER_FALLBACK)]
            )
        };
    }

    /** Runs the hand-over of a leg a settlement or a reconnect named, if any, in its track's order: `write` gets what it takes. */
    async runHandOver(
        candidate: BrowserMessageFallbackCandidate | undefined,
        write: (taken: BrowserMessageFallbackController.Take, turn: KeyedSerialRuns.Turn) => Promise<void>
    ): Promise<void> {
        if (candidate !== undefined) {
            await this.runInTrackOrder(
                toALOrderingTrackKey(candidate.message),
                async (turn) => await write(this.takeHandOver(candidate), turn)
            );
        }
    }

    /**
     * What the hand-over a settlement started takes once its turn comes: on a track, the leg with every lower one of
     * its track; on none, the leg alone. A leg a WS first admission of its track already took, or whose handle ended
     * first, is not taken again. Nor is one whose connection ended meanwhile: it waits for `resume`.
     */
    private takeHandOver(candidate: BrowserMessageFallbackCandidate): BrowserMessageFallbackController.Take {
        const nothing = { candidates: [], settlements: [] };
        if (readFallbackAtMs(candidate.context) === undefined) {
            return nothing;
        }
        const trackKey = toALOrderingTrackKey(candidate.message);
        if (trackKey !== undefined) {
            return this.takeTrack(trackKey, toLegSeq(candidate), candidate.context);
        }
        const msgId = candidate.message.id.msgId;
        const watch = this.watches.get(msgId);
        if (watch?.state !== 'handing-over') {
            return nothing;
        }
        this.watches.delete(msgId);
        return { candidates: [candidate], settlements: [watch.fallback] };
    }

    /**
     * Hands each leg to WS in turn, each re-admitted on WS before the next is handed over, inside the turn of the task
     * that took them: a leg re-admitted once that turn no longer holds the track fails instead (`readmit`).
     */
    async writeHandOvers(
        candidates: readonly BrowserMessageFallbackCandidate[],
        turn: KeyedSerialRuns.Turn
    ): Promise<void> {
        for (const candidate of candidates) {
            await writeFallback(candidate, turn);
        }
    }

    /**
     * Marks a watched RTC leg handing over when this settlement ends it inside the deadline, and names it for the
     * registry to hand over in its track's order. The registry records the settlement itself, but no
     * `receipt-exhausted`, which would otherwise end a message the WS leg is to own. A leg already handing over drops a
     * later `receipt-exhausted` or `relay-rejected` for the same reason.
     */
    recordSettlement(settlement: ALDeliverySettlement): BrowserMessageFallbackController.Recorded {
        const watch = this.watches.get(settlement.msgId);
        if (watch?.state === 'handing-over') {
            const isRtcEnd = settlement.kind === 'receipt-exhausted' || settlement.kind === 'relay-rejected';
            return { settlements: isRtcEnd ? [] : [settlement], handOver: undefined };
        }
        if (watch === undefined) {
            return { settlements: [settlement], handOver: undefined };
        }
        const { candidate } = watch;
        const trigger = resolveALDeliveryFallbackTrigger({
            settlement,
            leg: 'rtc',
            notReadyRun: watch.notReadyRun
        });
        if (trigger.kind === 'continue') {
            this.watches.set(settlement.msgId, { ...watch, notReadyRun: trigger.notReadyRun });
            return { settlements: [settlement], handOver: undefined };
        }
        const handOver = this.startHandOver(watch, trigger);
        return {
            settlements: handOver !== undefined && settlement.kind === 'receipt-exhausted' ? [] : [settlement],
            handOver
        };
    }

    /** Marks a watched leg handing over inside its deadline; past it, the leg is watched no more. */
    private startHandOver(
        { candidate }: BrowserMessageFallbackWatch,
        cause: BrowserMessageFallbackCause
    ): BrowserMessageFallbackCandidate | undefined {
        const msgId = candidate.message.id.msgId;
        const atMs = readFallbackAtMs(candidate.context);
        if (atMs === undefined || !isInsideDeadline(candidate, atMs)) {
            this.watches.delete(msgId);
            return undefined;
        }
        const fallback = toCarrierFallback(candidate, atMs, cause);
        this.watches.set(msgId, { state: 'handing-over', candidate, fallback });
        return candidate;
    }
}

/** The leg's sequence on its track; a leg on no track is never compared. */
function toLegSeq(candidate: BrowserMessageFallbackCandidate): number {
    return candidate.message.ordering?.seq ?? 0;
}

function isInsideDeadline(candidate: BrowserMessageFallbackCandidate, atMs: number | undefined): boolean {
    return atMs !== undefined && !isALDeliveryFallbackPastDeadline(candidate.message.constraints?.expiresAtMs, atMs);
}

function readFallbackAtMs(context: ApiMiddleware): number | undefined {
    return context.serverTime.readWindow().right?.latestEpochMs;
}

function toCarrierFallback(
    candidate: BrowserMessageFallbackCandidate,
    atMs: number,
    cause: BrowserMessageFallbackCause
): ALDeliverySettlement {
    return {
        kind: 'carrier-fallback',
        msgId: candidate.message.id.msgId,
        traceId: candidate.message.id.traceId,
        carrier: 'rtc',
        atMs,
        to: 'ws',
        reason: cause.reason,
        detail: cause.detail
    };
}

/** A hand-over that fails leaves the WS leg to try anyway: the RTC owner is gone or disposed. */
async function writeFallback(candidate: BrowserMessageFallbackCandidate, turn: KeyedSerialRuns.Turn): Promise<void> {
    const msgId = candidate.message.id.msgId;
    await candidate.context.middleware.rtcRxStreamer.handOverOutbox(msgId).catch((caught) => {
        console.error(`AL RTC hand-over of ${msgId} failed; admitting it on WS anyway`, toError(caught));
    });
    await candidate.readmit(turn);
}
