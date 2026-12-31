import { notifyListener } from '@shared-web/browser/messages/rallar-listener-delivery.ts';
import type {
    RallarMessage,
    RallarMessageDeliveryListener,
    RallarMessageDeliveryOutcome,
    RallarMessageHandle,
    RallarMessagePayload,
    RallarMessageReplyOutcome,
    RallarMessageReplyWaitOptions,
    RallarMessageWaitOptions
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { RallarUnsubscribe } from '@shared-web/browser/rallar-shared-contracts.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { resolveALMessageEffectiveExpireAtMs } from '@shared/al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { toALCorrId } from '@shared/al-contracts/reply/to-al-reply-actions.ts';
import {
    createInitialALDeliveryLifecycle,
    isALDeliveryTerminal,
    type ALDeliveryLifecycle,
    type ALDeliverySettlement,
    type ALDeliveryState
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import {
    computeALDeliveryDeadline,
    computeALDeliveryLifecycle,
    computeALDeliveryUnobservable
} from '@shared/alm/delivery/compute-al-delivery-lifecycle.ts';
import { resolveALDeliveryReceiptAlgo } from '@shared/alm/delivery/resolve-al-delivery-receipt-algo.ts';
import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';
import type { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';
import {
    BrowserMessageFallbackController,
    type BrowserMessageFallbackCandidate
} from './browser-message-fallback-controller.ts';
import { BrowserMessageReplySlot } from './reply/browser-message-reply-slot.ts';
import { validateBrowserReplyRoute } from './reply/validate-browser-reply-route.ts';

/** The mutable observation of one message; the handle handed to the sender closes over exactly this object. */
interface DeliveryObservation {
    readonly readDeadlineEpochMs: (lifecycle: ALDeliveryLifecycle) => number | undefined;
    readonly rtcCapture: RtcSignalingDiagnostics.Readout<RtcSignalingDiagnostics.CaptureReceipt>;
    readonly msgId: string;
    readonly corrId: string;
    readonly traceId: string;
    readonly replyToMsgId: string | undefined;
    readonly listeners: Set<RallarMessageDeliveryListener>;
    readonly waits: Map<number, DeliveryWait>;
    readonly deadlines: Set<DeliveryDeadlineTimer>;
    readonly replySlot: BrowserMessageReplySlot;
    /** Why no reply to the message can travel; empty for a message whose reply can. */
    readonly replyRouteIssues: readonly RallarValidationIssue[];
    lifecycle: ALDeliveryLifecycle;
    /**
     * The carrier of the last settlement seen, which is the one a cancel is recorded against; after a
     * `carrier-fallback` row it names the carrier the message left until the WS admission settles.
     */
    carrier: ALDeliveryCarrier;
    /** When the lifecycle first became terminal; retention ages a terminal entry from it. */
    terminalAtMs: number | undefined;
}

interface DeliveryWait {
    readonly until: readonly ALDeliveryState[] | undefined;
    resolve(outcome: RallarMessageDeliveryOutcome): void;
    /** Drops the wait from its observation and clears the timers and abort listener it armed. */
    release(): void;
}

interface DeliveryEntry {
    readonly observation: DeliveryObservation;
    readonly handle: RallarMessageHandle;
}

/** What one wait's deadline timer needs to fire, publish, and re-arm itself. */
interface DeliveryDeadlineTimer {
    readonly observation: DeliveryObservation;
    timerId: ReturnType<typeof setTimeout> | undefined;
}

export namespace BrowserRallarDeliveryRegistry {
    export interface Open {
        readonly message: ALMessage;
        readonly carrier: ALDeliveryCarrier;
        readonly readDeadlineEpochMs: (lifecycle: ALDeliveryLifecycle) => number | undefined;
        readonly rtcCapture?: RtcSignalingDiagnostics.Readout<RtcSignalingDiagnostics.CaptureReceipt>;
    }

    export interface Input {
        readonly nowMs: () => number;
        /** What a track task's hold bound runs on (ruling 9): past it, the track's next task starts. */
        readonly timers: Timers;
        /** Terminal entries are kept this long so a late `wait()` still reads its evidence. */
        readonly retainTerminalMs: number;
        readonly maxEntries: number;
        /**
         * Reaches every carrier owner the message was admitted to, under the message's own trace; the registry records
         * the `cancelled` settlement itself.
         */
        cancel(msgId: string, traceId: string): void;
    }

    export interface ReplyCounts {
        readonly repliesHeld: number;
        readonly replyWaitsOpen: number;
    }
}

/** Owns the browser's delivery observations: the open handles, their listeners and waits, and retention. */
export class BrowserRallarDeliveryRegistry {
    private readonly entries = new Map<string, DeliveryEntry>();
    private readonly input: BrowserRallarDeliveryRegistry.Input;
    private readonly fallback: BrowserMessageFallbackController;
    private waitCount = 0;

    constructor(input: BrowserRallarDeliveryRegistry.Input) {
        this.input = input;
        this.fallback = new BrowserMessageFallbackController(input.timers);
    }

    /** Returns the existing handle for the same msgId, because a fallback re-sends the same message. */
    open(input: BrowserRallarDeliveryRegistry.Open): RallarMessageHandle {
        const { message } = input;
        const existing = this.entries.get(message.id.msgId);
        if (existing !== undefined) {
            return existing.handle;
        }

        const observation = this.createObservation(input);
        const entry: DeliveryEntry = { observation, handle: this.createHandle(observation) };
        this.entries.set(observation.msgId, entry);
        this.retainEntries();
        return entry.handle;
    }

    updateDeadline(message: ALMessage): void {
        const observation = this.entries.get(message.id.msgId)?.observation;
        const expiresAtMs = resolveALMessageEffectiveExpireAtMs(message);
        if (
            !observation || expiresAtMs === undefined ||
            expiresAtMs >= (observation.lifecycle.expiresAtMs ?? Infinity)
        ) {
            return;
        }
        const now = observation.readDeadlineEpochMs(observation.lifecycle);
        this.publishLifecycle(
            observation,
            computeALDeliveryDeadline({ ...observation.lifecycle, expiresAtMs }, now)
        );
        this.rescheduleDeadlineTimers(observation);
    }

    /** Each open wait's deadline timer again, on a new connection: none can run while the page has no server time. */
    rescheduleDeadlines(): void {
        this.entries.forEach(({ observation }) => this.rescheduleDeadlineTimers(observation));
    }

    /** The dispatch hands the admitted RTC leg of an `rtc-with-ws-fallback` send to the one fallback owner (D56). */
    watchFallback(candidate: BrowserMessageFallbackCandidate): void {
        const observation = this.entries.get(candidate.message.id.msgId)?.observation;
        if (observation !== undefined && !isALDeliveryTerminal(observation.lifecycle)) {
            this.fallback.watch(candidate);
        }
    }

    /**
     * Observes an RTC leg of an `rtc-with-ws-fallback` send a reload resumed (P4), which no caller holds a handle for,
     * and watches it as `watchFallback` does a live leg. A send this page already observes keeps its handle and gets no
     * second one; only a watch an earlier connection left moves to this one (D1490).
     */
    watchResumed(
        candidate: BrowserMessageFallbackCandidate,
        readDeadlineEpochMs: (lifecycle: ALDeliveryLifecycle) => number | undefined
    ): RallarMessageHandle | undefined {
        if (this.entries.has(candidate.message.id.msgId)) {
            this.startHandOvers(this.fallback.resume(candidate));
            return undefined;
        }
        const handle = this.open({ message: candidate.message, carrier: 'rtc', readDeadlineEpochMs });
        this.fallback.watch(candidate);
        return handle;
    }

    /**
     * Runs a task of an ordering track's WS work -- a fallback send's first RTC leg, any other WS first admission, a
     * hand-over -- after every one given for the track before it, so the WS pair admits the track's sequences in
     * ascending order (ruling 9).
     */
    async runInTrackOrder<T>(
        trackKey: string | undefined,
        task: (turn: KeyedSerialRuns.Turn) => Promise<T>
    ): Promise<T> {
        return await this.fallback.runInTrackOrder(trackKey, task);
    }

    /**
     * Hands every leg of the track the fallback owner still holds to WS, ascending, before a WS first admission mints
     * the track's next sequence there; the caller runs in the track's order (`runInTrackOrder`), in `turn`.
     */
    async handOverTrack(trackKey: string, context: ApiMiddleware, turn: KeyedSerialRuns.Turn): Promise<void> {
        await this.writeTakenHandOvers(this.fallback.takeTrack(trackKey, Number.POSITIVE_INFINITY, context), turn);
    }

    /**
     * A msgId the registry never opened is ignored: it observes only the messages it handed a handle for, and the
     * fallback owner watches only legs whose entry is open (a terminal or evicted entry releases its watch). A leg the
     * settlement hands over is handed over in its track's order, with the lower legs of its track, unless a WS first
     * admission of the track took it first; each taken lower leg's own `carrier-fallback` lands on its own handle.
     */
    record(settlement: ALDeliverySettlement): void {
        const recorded = this.fallback.recordSettlement(settlement);
        this.recordEach(recorded.settlements);
        this.startHandOvers(recorded.handOvers);
    }

    private startHandOvers(candidates: readonly BrowserMessageFallbackCandidate[]): void {
        candidates.forEach((candidate) => void this.writeHandOver(candidate));
    }

    private async writeHandOver(candidate: BrowserMessageFallbackCandidate): Promise<void> {
        await this.fallback.runInTrackOrder(
            toALOrderingTrackKey(candidate.message),
            async (turn) => await this.writeTakenHandOvers(this.fallback.takeHandOver(candidate), turn)
        );
    }

    private async writeTakenHandOvers(
        taken: BrowserMessageFallbackController.Take,
        turn: KeyedSerialRuns.Turn
    ): Promise<void> {
        this.recordEach(taken.settlements);
        await this.fallback.writeHandOvers(taken.candidates, turn);
    }

    private recordEach(settlements: readonly ALDeliverySettlement[]): void {
        settlements.forEach((settlement) => this.recordOn(this.entries.get(settlement.msgId), settlement));
    }

    private recordOn(entry: DeliveryEntry | undefined, settlement: ALDeliverySettlement): void {
        if (entry === undefined) {
            return;
        }
        entry.observation.carrier = settlement.carrier;
        this.publishLifecycle(entry.observation, computeALDeliveryLifecycle(entry.observation.lifecycle, settlement));
    }

    /** A reply to a msgId the registry no longer retains is `unobserved`: it has no entry, so it has no slot. */
    recordReply(reply: RallarMessage<RallarMessagePayload>): BrowserMessageReplySlot.Admission {
        const replyToMsgId = reply.raw.actions?.replyToMsgId;
        const entry = replyToMsgId === undefined ? undefined : this.entries.get(replyToMsgId);
        return entry === undefined
            ? { kind: 'late', cause: 'unobserved' }
            : entry.observation.replySlot.record(reply);
    }

    getReplyCounts(): BrowserRallarDeliveryRegistry.ReplyCounts {
        const slots = [...this.entries.values()].map(({ observation }) => observation.replySlot);
        return {
            repliesHeld: slots.filter((slot) => slot.holdsReply()).length,
            replyWaitsOpen: slots.reduce((waits, slot) => waits + slot.getWaitCount(), 0)
        };
    }

    /** Ends one observation whose captured transport no longer exists. */
    release(msgId: string): void {
        const observation = this.entries.get(msgId)?.observation;
        if (observation) {
            this.releaseObservation(observation);
        }
    }

    /** Session end/replacement preserves terminal evidence, releases every live observation and ends every reply wait. */
    releaseAll(): void {
        for (const { observation } of [...this.entries.values()]) {
            this.releaseObservation(observation);
            observation.replySlot.endWaits(observation.lifecycle);
        }
    }

    /** Undefined once retention removed the entry, so a caller holds no observation beyond the registry bounds. */
    getHandle(msgId: string): RallarMessageHandle | undefined {
        return this.entries.get(msgId)?.handle;
    }

    size(): number {
        return this.entries.size;
    }

    private createObservation({
        message,
        carrier,
        readDeadlineEpochMs,
        rtcCapture = Object.freeze({ status: 'unavailable', reason: 'absent' })
    }: BrowserRallarDeliveryRegistry.Open): DeliveryObservation {
        return {
            readDeadlineEpochMs,
            rtcCapture,
            msgId: message.id.msgId,
            corrId: toALCorrId(message),
            traceId: message.id.traceId,
            replyToMsgId: message.actions?.replyToMsgId,
            listeners: new Set(),
            waits: new Map(),
            deadlines: new Set(),
            lifecycle: createInitialALDeliveryLifecycle({
                msgId: message.id.msgId,
                typeId: message.payload.typeId,
                ackMode: message.delivery?.ack ?? 'none',
                receiptAlgo: resolveALDeliveryReceiptAlgo(message),
                expiresAtMs: resolveALMessageEffectiveExpireAtMs(message),
                submittedAtMs: message.id.ts
            }),
            carrier,
            terminalAtMs: undefined,
            replySlot: new BrowserMessageReplySlot(
                message.targets?.mode === 'unicast' ? message.targets.toPeerId : undefined
            ),
            replyRouteIssues: validateBrowserReplyRoute(message)
        };
    }

    private createHandle(observation: DeliveryObservation): RallarMessageHandle {
        return {
            msgId: observation.lifecycle.msgId,
            typeId: observation.lifecycle.typeId,
            corrId: observation.corrId,
            traceId: observation.traceId,
            replyToMsgId: observation.replyToMsgId,
            rtcCapture: () => observation.rtcCapture,
            lifecycle: () => this.readLifecycle(observation),
            onEvent: (listener) => subscribeToObservation(observation, listener),
            wait: async (options) => await this.wait(observation, options ?? {}),
            awaitReply: async (options) => await this.awaitReply(observation, options),
            cancel: () => this.cancel(observation)
        };
    }

    /** Stores the reduced lifecycle, then settles the waits it satisfies, then notifies the listeners. */
    private publishLifecycle(observation: DeliveryObservation, next: ALDeliveryLifecycle): void {
        observation.lifecycle = next;
        if (observation.terminalAtMs === undefined && isALDeliveryTerminal(next)) {
            observation.terminalAtMs = this.input.nowMs();
            this.fallback.release(observation.msgId);
        }

        settleReachedWaits(observation, next);
        observation.replySlot.settleLifecycle(next);
        notifyObservationListeners(observation, next);
    }

    /** A lane states the deadline only for a send it held; a sent, unanswered message lapses here, when read. */
    private readLifecycle(observation: DeliveryObservation): ALDeliveryLifecycle {
        if (isALDeliveryTerminal(observation.lifecycle)) {
            return observation.lifecycle;
        }
        const now = observation.readDeadlineEpochMs(observation.lifecycle);
        const deadlined = computeALDeliveryDeadline(observation.lifecycle, now);
        if (deadlined !== observation.lifecycle) {
            this.publishLifecycle(observation, deadlined);
        }
        return observation.lifecycle;
    }

    /** Ends an observation the registry can no longer follow: eviction, session end, or replacement. */
    private releaseObservation(observation: DeliveryObservation): void {
        const released = computeALDeliveryUnobservable(observation.lifecycle);
        if (released !== observation.lifecycle) {
            this.publishLifecycle(observation, released);
        }
    }

    private cancel(observation: DeliveryObservation): void {
        // The deadline decides terminality here too, so an elapsed message ends `expired` and
        // reaches no owner, whether or not anything read the handle first.
        if (isALDeliveryTerminal(this.readLifecycle(observation))) {
            return;
        }

        this.input.cancel(observation.msgId, observation.traceId);
        // An owner that held the message emits its own `cancelled` synchronously inside that call.
        if (isALDeliveryTerminal(observation.lifecycle)) {
            return;
        }

        this.record({
            kind: 'cancelled',
            msgId: observation.msgId,
            traceId: observation.traceId,
            carrier: observation.carrier,
            atMs: this.input.nowMs()
        });
    }

    private async wait(
        observation: DeliveryObservation,
        options: RallarMessageWaitOptions
    ): Promise<RallarMessageDeliveryOutcome> {
        const current = this.readLifecycle(observation);
        if (isDeliveryWaitSatisfied(current, options.until)) {
            return { status: 'settled', lifecycle: current };
        }
        if (options.signal?.aborted === true) {
            return { status: 'aborted', lifecycle: current };
        }

        return await new Promise<RallarMessageDeliveryOutcome>((resolve) => {
            this.startWait(observation, options, resolve);
        });
    }

    /**
     * A message no reply can travel to is refused before any timer is armed. Otherwise the message deadline ends the
     * reply wait `undelivered` when it lapses, whoever reads the lifecycle first.
     */
    private async awaitReply<T>(
        observation: DeliveryObservation,
        options: RallarMessageReplyWaitOptions
    ): Promise<RallarMessageReplyOutcome<T>> {
        if (observation.replyRouteIssues.length > 0) {
            return {
                status: 'unanswerable',
                issues: observation.replyRouteIssues,
                lifecycle: this.readLifecycle(observation)
            };
        }

        const deadline: DeliveryDeadlineTimer = { observation, timerId: undefined };
        observation.deadlines.add(deadline);
        this.scheduleDeadlineTimer(deadline);
        try {
            return await observation.replySlot.awaitReply<T>(() => this.readLifecycle(observation), options);
        }
        finally {
            observation.deadlines.delete(deadline);
            clearTimeout(deadline.timerId);
        }
    }

    /** The only place a delivery wait's timers exist: one for the caller's timeout, one for the message deadline. */
    private startWait(
        observation: DeliveryObservation,
        options: RallarMessageWaitOptions,
        resolve: (outcome: RallarMessageDeliveryOutcome) => void
    ): void {
        this.waitCount += 1;
        const waitId = this.waitCount;
        const armed = new AbortController();
        let timeout: ReturnType<typeof setTimeout> | undefined;
        const deadline: DeliveryDeadlineTimer = { observation, timerId: undefined };
        observation.deadlines.add(deadline);
        const release = (): void => {
            observation.deadlines.delete(deadline);
            observation.waits.delete(waitId);
            armed.abort();
            clearTimeout(deadline.timerId);
            clearTimeout(timeout);
        };

        observation.waits.set(waitId, { until: options.until, resolve, release });
        options.signal?.addEventListener('abort', () => {
            release();
            resolve({ status: 'aborted', lifecycle: this.readLifecycle(observation) });
        }, { signal: armed.signal });

        if (options.timeoutMs !== undefined) {
            timeout = setTimeout(() => {
                release();
                resolve({ status: 'timeout', lifecycle: this.readLifecycle(observation) });
            }, options.timeoutMs);
        }

        this.scheduleDeadlineTimer(deadline);
    }

    private rescheduleDeadlineTimers(observation: DeliveryObservation): void {
        for (const deadline of observation.deadlines) {
            clearTimeout(deadline.timerId);
            this.scheduleDeadlineTimer(deadline);
        }
    }

    /** Re-read the current deadline if a timer fires before the wall clock reaches it. */
    private scheduleDeadlineTimer(deadline: DeliveryDeadlineTimer): void {
        const expiresAtMs = deadline.observation.lifecycle.expiresAtMs;
        if (expiresAtMs === undefined) {
            return;
        }
        const now = deadline.observation.readDeadlineEpochMs(deadline.observation.lifecycle);
        if (now === undefined) {
            // No connection, no server time: the next connection schedules it again (`rescheduleDeadlines`).
            return;
        }
        deadline.timerId = setTimeout(() => {
            if (!isALDeliveryTerminal(this.readLifecycle(deadline.observation))) {
                this.scheduleDeadlineTimer(deadline);
            }
        }, Math.min(2_147_483_647, Math.max(1, expiresAtMs - now)));
    }

    /**
     * Retention runs only here: aged terminal entries without an open reply wait, then the oldest terminal, then the
     * oldest live ones. Every dropped entry releases its reply slot.
     */
    private retainEntries(): void {
        this.dropAgedTerminalEntries();
        this.dropOldestTerminalEntries();
        this.releaseOldestEntries();
    }

    private dropAgedTerminalEntries(): void {
        const nowMs = this.input.nowMs();
        for (const entry of this.entries.values()) {
            const terminalAtMs = entry.observation.terminalAtMs;
            if (
                terminalAtMs !== undefined && nowMs - terminalAtMs > this.input.retainTerminalMs &&
                entry.observation.replySlot.getWaitCount() === 0
            ) {
                this.dropTerminalEntry(entry.observation);
            }
        }
    }

    private dropOldestTerminalEntries(): void {
        for (const entry of this.entries.values()) {
            if (this.entries.size <= this.input.maxEntries) {
                return;
            }
            if (entry.observation.terminalAtMs !== undefined) {
                this.dropTerminalEntry(entry.observation);
            }
        }
    }

    private dropTerminalEntry(observation: DeliveryObservation): void {
        this.entries.delete(observation.msgId);
        observation.replySlot.release(observation.lifecycle);
    }

    private releaseOldestEntries(): void {
        const evicted: DeliveryObservation[] = [];
        for (const [msgId, entry] of this.entries) {
            if (this.entries.size <= this.input.maxEntries) {
                break;
            }
            this.entries.delete(msgId);
            entry.observation.replySlot.release(computeALDeliveryUnobservable(entry.observation.lifecycle));
            evicted.push(entry.observation);
        }

        // Listeners run only once the map has settled: one that re-sends on `unobservable`
        // re-enters `open()`, and it must not do that inside a live eviction.
        for (const observation of evicted) {
            this.releaseObservation(observation);
        }
    }
}

function subscribeToObservation(
    observation: DeliveryObservation,
    listener: RallarMessageDeliveryListener
): RallarUnsubscribe {
    observation.listeners.add(listener);
    return () => {
        observation.listeners.delete(listener);
    };
}

function settleReachedWaits(observation: DeliveryObservation, lifecycle: ALDeliveryLifecycle): void {
    for (const wait of [...observation.waits.values()]) {
        if (isDeliveryWaitSatisfied(lifecycle, wait.until)) {
            wait.release();
            wait.resolve({ status: 'settled', lifecycle });
        }
    }
}

function notifyObservationListeners(
    observation: DeliveryObservation,
    lifecycle: ALDeliveryLifecycle
): void {
    for (const listener of [...observation.listeners]) {
        notifyListener(listener, lifecycle);
    }
}

function isDeliveryWaitSatisfied(
    lifecycle: ALDeliveryLifecycle,
    until: readonly ALDeliveryState[] | undefined
): boolean {
    return isALDeliveryTerminal(lifecycle) || until?.includes(lifecycle.state) === true;
}
