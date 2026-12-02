import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALDeliveryFallbackReason, ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import {
    isALDeliveryFallbackPastDeadline,
    resolveALDeliveryFallbackTrigger
} from '@shared/alm/delivery/resolve-al-delivery-fallback-trigger.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import { toError } from '@shared/resilience/to-error.ts';

/**
 * The admitted RTC leg of an `rtc-with-ws-fallback` send: what a hand-over needs, and the dispatch's own
 * admission of the same envelope on WS, so the dispatch stays the one place that admits (Q2).
 */
export interface BrowserMessageFallbackCandidate {
    /** The envelope the RTC admission returned: its frozen audience and its deadline travel to WS unchanged. */
    readonly message: ALMessage;
    /** The middleware whose RTC owner hands the message over. */
    readonly context: ApiMiddleware;
    /** Admits `message` on WS with `canFallback: false` in the epoch the first leg captured; never rejects. */
    readonly readmit: () => Promise<void>;
}

/** One watched RTC leg and the consecutive `not-ready` attempts counted on it so far. */
interface BrowserMessageFallbackWatch {
    readonly candidate: BrowserMessageFallbackCandidate;
    notReadyRun: number;
}

/** Why a watched leg was handed to WS, as its `carrier-fallback` states it. */
interface BrowserMessageFallbackCause {
    readonly reason: ALDeliveryFallbackReason;
    readonly detail: string;
}

/** A lower leg handed over because a later sequence of its track went to WS (ruling 9). */
const TRACK_ORDER_FALLBACK: BrowserMessageFallbackCause = {
    reason: 'track-order',
    detail: 'A later sequence of its ordering track went to WS; this one was handed over before it.'
};

/** Watched legs a hand-over takes, ascending by sequence, and the `carrier-fallback` the registry records for each. */
interface BrowserMessageFallbackTake {
    readonly candidates: readonly BrowserMessageFallbackCandidate[];
    readonly settlements: readonly ALDeliverySettlement[];
}

/**
 * Post-admission fallback for `rtc-with-ws-fallback` (D56). The registry hands it every settlement it
 * records; on a declared retryable outcome of a watched RTC leg inside the unchanged deadline it hands the
 * message to WS once: the RTC owner ends its own work without a `cancelled`, and the dispatch admits the
 * same envelope on WS. A durable message resumed after a reload has no handle, so it is never watched (Q9).
 *
 * The WS pair admits an ordering track's sequences in ascending order (ruling 9): the WS server reads a sequence
 * that overtook a lower one as that one's omission and drops the lower one as stale. So the legs of a track run one at
 * a time (`writeInTrackOrder`): a first RTC admission with its admission-time fallback, and each hand-over. Whenever a
 * sequence goes to WS, every lower watched leg of its track -- admitted on RTC and not ended, the legs that could still
 * hand over later -- is handed over first, ascending, each with its own `carrier-fallback` (`track-order`).
 */
export class BrowserMessageFallbackController {
    private readonly watches = new Map<string, BrowserMessageFallbackWatch>();
    private readonly trackRuns = new KeyedSerialRuns<string>();

    /** The first registration of a msgId wins: a fallback re-sends the same envelope. */
    watch(candidate: BrowserMessageFallbackCandidate): void {
        const msgId = candidate.message.id.msgId;
        if (!this.watches.has(msgId)) {
            this.watches.set(msgId, { candidate, notReadyRun: 0 });
        }
    }

    release(msgId: string): void {
        this.watches.delete(msgId);
    }

    /** Runs `task` after every leg of the track given before it; a message on no track runs at once. */
    async writeInTrackOrder<T>(trackKey: string | undefined, task: () => Promise<T>): Promise<T> {
        return trackKey === undefined ? await task() : await this.trackRuns.run(trackKey, task);
    }

    /**
     * Takes every watched leg of the track inside its deadline, for an admission-time fallback that is about to mint the
     * track's next sequence on WS; the caller already runs in the track's order and hands them over (`writeHandOvers`).
     */
    takeTrack(trackKey: string, context: ApiMiddleware): BrowserMessageFallbackTake {
        return this.takeLowerLegs(trackKey, Number.POSITIVE_INFINITY, readFallbackAtMs(context));
    }

    /** Hands each leg to WS in turn, each re-admitted on WS before the next is handed over. */
    async writeHandOvers(candidates: readonly BrowserMessageFallbackCandidate[]): Promise<void> {
        for (const candidate of candidates) {
            await writeFallback(candidate);
        }
    }

    /**
     * Starts the hand-over and the WS re-admission when this settlement ends a watched RTC leg inside the
     * deadline, after the lower legs of its track it takes with it. Returns what the registry records: the
     * settlement itself, or the `carrier-fallback` beside it -- instead of it for a `receipt-exhausted`, which would
     * otherwise end a message the WS leg now owns -- preceded by each taken lower leg's own `carrier-fallback`.
     */
    recordSettlement(settlement: ALDeliverySettlement): readonly ALDeliverySettlement[] {
        const watch = this.watches.get(settlement.msgId);
        if (watch === undefined) {
            return [settlement];
        }
        const trigger = resolveALDeliveryFallbackTrigger({
            settlement,
            leg: 'rtc',
            notReadyRun: watch.notReadyRun
        });
        if (trigger.kind === 'continue') {
            watch.notReadyRun = trigger.notReadyRun;
            return [settlement];
        }
        this.watches.delete(settlement.msgId);
        const { candidate } = watch;
        const atMs = readFallbackAtMs(candidate.context);
        if (atMs === undefined || isALDeliveryFallbackPastDeadline(candidate.message.constraints?.expiresAtMs, atMs)) {
            return [settlement];
        }
        const trackKey = toALOrderingTrackKey(candidate.message);
        const lower = trackKey === undefined
            ? { candidates: [], settlements: [] }
            : this.takeLowerLegs(trackKey, candidate.message.ordering?.seq ?? 0, atMs);
        const handOvers = [...lower.candidates, candidate];
        void this.writeInTrackOrder(trackKey, async () => await this.writeHandOvers(handOvers));
        const fallback = toCarrierFallback(candidate, atMs, trigger);
        return settlement.kind === 'receipt-exhausted'
            ? [...lower.settlements, fallback]
            : [...lower.settlements, settlement, fallback];
    }

    /**
     * The watched legs of the track below `belowSeq` that may still hand over, ascending; each leaves the watches. A
     * leg past its deadline, or one the clock cannot judge, stays: it never hands over, so it never reaches WS late.
     */
    private takeLowerLegs(trackKey: string, belowSeq: number, atMs: number | undefined): BrowserMessageFallbackTake {
        if (atMs === undefined) {
            return { candidates: [], settlements: [] };
        }
        const candidates = [...this.watches.values()]
            .map(({ candidate }) => candidate)
            .filter(({ message }) =>
                toALOrderingTrackKey(message) === trackKey && (message.ordering?.seq ?? 0) < belowSeq &&
                !isALDeliveryFallbackPastDeadline(message.constraints?.expiresAtMs, atMs)
            )
            .toSorted((left, right) => (left.message.ordering?.seq ?? 0) - (right.message.ordering?.seq ?? 0));
        for (const { message } of candidates) {
            this.watches.delete(message.id.msgId);
        }
        return {
            candidates,
            settlements: candidates.map((candidate) => toCarrierFallback(candidate, atMs, TRACK_ORDER_FALLBACK))
        };
    }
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
async function writeFallback(candidate: BrowserMessageFallbackCandidate): Promise<void> {
    const msgId = candidate.message.id.msgId;
    await candidate.context.middleware.rtcRxStreamer.handOverOutbox(msgId).catch((caught) => {
        console.error(`AL RTC hand-over of ${msgId} failed; admitting it on WS anyway`, toError(caught));
    });
    await candidate.readmit();
}
