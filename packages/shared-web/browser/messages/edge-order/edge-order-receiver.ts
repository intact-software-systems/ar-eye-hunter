import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { scheduleAtDeadline } from '@shared/resilience/timing/schedule-at-deadline.ts';

import {
    computeEdgeOrderStreamStep,
    type EdgeOrderStreamStep
} from '@shared-web/browser/messages/edge-order/compute-edge-order-stream-step.ts';
import {
    createEdgeOrderReceivedStream,
    toEdgeOrderStreamKey,
    type EdgeOrderHeldMessage,
    type EdgeOrderReceivedStream,
    type EdgeOrderStreamOrigin
} from '@shared-web/browser/messages/edge-order/edge-order-received-stream.ts';
import type { EdgeOrderReceiverLimits } from '@shared-web/browser/messages/edge-order/edge-order-receiver-limits.ts';
import type { EdgeOrderStamp } from '@shared-web/browser/messages/edge-order/edge-order-stamp.ts';
import type { EdgeOrderStreamWaits } from '@shared-web/browser/messages/edge-order/edge-order-stream-waits.ts';
import type { RallarMessageOrderGap } from '@shared-web/browser/messages/rallar-message-contracts.ts';

export namespace EdgeOrderReceiver {
    export interface Arrival<Message> {
        /** The channel the message came on, its sender and its room; with the stamp's stream they name the stream. */
        readonly origin: Omit<EdgeOrderStreamOrigin, 'stream'>;
        readonly stamp: EdgeOrderStamp;
        /** The waits that stand for the channel now: the stream follows them from this arrival on. */
        readonly waits: EdgeOrderStreamWaits;
        readonly expiresAtMs: number;
        readonly byteLength: number;
        readonly message: Message;
    }

    /** Both ports are called inside `accept` or a wake, one stream's messages in position order, and must not throw. */
    export interface Dependencies<Message> {
        readonly timers: Timers;
        /**
         * `lateByMs` is how late the wake that decided the hand-over ran, 0 for one on time or brought by an
         * arrival: the message was not past its deadline at the instant the wake was planned for.
         */
        handOver(message: Message, origin: EdgeOrderStreamOrigin, lateByMs: number): void;
        reportGap(gap: RallarMessageOrderGap): void;
    }

    /** `expired`: the arrival was already past its own deadline, so its position was given up, not handed over. */
    export type Outcome = 'handed-over' | 'held' | 'late' | 'duplicate' | 'expired';

    export interface Counts {
        readonly streams: number;
        readonly heldMessages: number;
        readonly lateMessages: number;
        readonly duplicateMessages: number;
        /**
         * Messages past their own deadline at the instant their turn was decided for, which is on arrival: a held
         * message's release is planned before its deadline, and a timer that runs late decides for that instant.
         */
        readonly expiredMessages: number;
        /** Held messages given up by `dropHeldMessages`. */
        readonly droppedMessages: number;
        /** The streams the stream cap pushed out whose position is still kept. */
        readonly evictedStreams: number;
    }
}

/** The receive side of edge order: it hands each sender's stream over in the positions its sender stamped. */
export class EdgeOrderReceiver<Message> {
    /** Oldest first by last arrival: an arrival takes its stream out and puts it back as the newest. */
    private readonly streams = new LatestRepository<string, EdgeOrderReceivedStream<Message>>();
    /**
     * The next position of each stream the stream cap pushed out, oldest eviction first. A stream that is heard
     * again takes its record back, so it goes on where it stood: a late copy stays late, and a message that is
     * missing is waited for as in any stream it follows.
     */
    private readonly evictedStreams: LatestRepository<string, number>;
    private readonly limits: EdgeOrderReceiverLimits;
    private readonly dependencies: EdgeOrderReceiver.Dependencies<Message>;
    private heldMessages = 0;
    private lateMessages = 0;
    private duplicateMessages = 0;
    private expiredMessages = 0;
    private droppedMessages = 0;

    constructor(limits: EdgeOrderReceiverLimits, dependencies: EdgeOrderReceiver.Dependencies<Message>) {
        this.limits = limits;
        this.dependencies = dependencies;
        this.evictedStreams = new LatestRepository({ maxEntries: limits.maxEvictedStreams });
    }

    accept(arrival: EdgeOrderReceiver.Arrival<Message>): EdgeOrderReceiver.Outcome {
        const nowMs = this.dependencies.timers.nowMs();
        const origin = { ...arrival.origin, stream: arrival.stamp.stream };
        const key = toEdgeOrderStreamKey(origin);
        // A due wake that has not run is settled first: the arrival finds the stream as an on-time wake left it.
        this.settleDueWake(this.streams.peek(key), nowMs);
        const known = this.streams.take(key);
        const forgotten = known === undefined ? this.takeStreamToForget(nowMs) : undefined;
        const stream = known ?? createEdgeOrderReceivedStream<Message>({
            origin,
            firstSeenAtMs: nowMs,
            waits: arrival.waits,
            nextPosition: this.evictedStreams.take(key)
        });
        stream.waits = arrival.waits;
        this.streams.acceptAt({ key, value: stream, nowEpochMs: nowMs });
        // The arrival's stream is in the table first: a hand-over can bring that stream's next arrival in the same turn.
        if (forgotten !== undefined) {
            forgotten.forgotten = true;
            this.release(forgotten);
            this.recordEvicted(forgotten);
        }
        return this.holdArrival(stream, arrival, nowMs);
    }

    /**
     * Gives up every held message and its timer, and keeps each stream's position: the clock the held messages
     * were judged by is gone, and a copy of a message already handed over must stay late.
     */
    dropHeldMessages(): number {
        const dropped = this.heldMessages;
        for (const key of this.streams.keys()) {
            const stream = this.streams.peek(key);
            if (stream !== undefined) {
                clearWake(stream);
                stream.held.clear();
                stream.heldBytes = 0;
            }
        }
        this.heldMessages = 0;
        this.droppedMessages += dropped;
        return dropped;
    }

    getCounts(): EdgeOrderReceiver.Counts {
        return {
            streams: this.streams.size(),
            heldMessages: this.heldMessages,
            lateMessages: this.lateMessages,
            duplicateMessages: this.duplicateMessages,
            expiredMessages: this.expiredMessages,
            droppedMessages: this.droppedMessages,
            evictedStreams: this.evictedStreams.size()
        };
    }

    private holdArrival(
        stream: EdgeOrderReceivedStream<Message>,
        arrival: EdgeOrderReceiver.Arrival<Message>,
        nowMs: number
    ): EdgeOrderReceiver.Outcome {
        const { stamp } = arrival;
        stream.endedBelowPosition = Math.max(stream.endedBelowPosition, stamp.lowestOpenPosition);
        if (stream.nextPosition !== undefined && stamp.position < stream.nextPosition) {
            this.lateMessages += 1;
            return 'late';
        }
        if (stream.held.has(stamp.position)) {
            this.duplicateMessages += 1;
            return 'duplicate';
        }

        stream.held.set(stamp.position, {
            stamp,
            expiresAtMs: arrival.expiresAtMs,
            byteLength: arrival.byteLength,
            heldSinceMs: nowMs,
            message: arrival.message
        });
        stream.heldBytes += arrival.byteLength;
        this.heldMessages += 1;
        this.release(stream);
        if (stream.held.has(stamp.position)) {
            return 'held';
        }
        return arrival.expiresAtMs <= nowMs ? 'expired' : 'handed-over';
    }

    /**
     * At the stream cap: the least recently heard stream that holds nothing, or else the least recently heard. Each
     * stream looked at settles its due wake first, so the choice is the one on-time wakes would have left.
     */
    private takeStreamToForget(nowMs: number): EdgeOrderReceivedStream<Message> | undefined {
        if (this.streams.size() < this.limits.maxStreams) {
            return undefined;
        }
        // A copy of the keys: a hand-over a settled wake makes can bring an arrival that changes the table.
        for (const key of [...this.streams.keys()]) {
            const stream = this.streams.peek(key);
            this.settleDueWake(stream, nowMs);
            if (stream?.held.size === 0 && this.streams.peek(key) === stream) {
                return this.streams.take(key);
            }
        }
        const [leastRecentKey] = this.streams.keys();
        return this.streams.take(leastRecentKey);
    }

    /** A stream that had started keeps its position; one pushed out while still entering has none to keep. */
    private recordEvicted(stream: EdgeOrderReceivedStream<Message>): void {
        if (stream.nextPosition !== undefined) {
            this.evictedStreams.set(toEdgeOrderStreamKey(stream.origin), stream.nextPosition);
        }
    }

    private settleDueWake(stream: EdgeOrderReceivedStream<Message> | undefined, nowMs: number): void {
        if (stream?.wake !== undefined && stream.wake.atMs <= nowMs) {
            this.release(stream);
        }
    }

    /**
     * Takes the stream's steps from the instant its wake was planned for, or from now when none is: a wake that runs
     * late, or not at all before the next arrival, decides each step at its planned instant, in order, only later.
     */
    private release(stream: EdgeOrderReceivedStream<Message>): void {
        const nowMs = this.dependencies.timers.nowMs();
        let atMs = Math.min(stream.wake?.atMs ?? nowMs, nowMs);
        clearWake(stream);
        let step = computeEdgeOrderStreamStep(stream, atMs, this.limits);
        while (step.kind !== 'rest') {
            if (step.kind !== 'wait') {
                this.takeStep(stream, step, atMs);
            }
            else if (step.untilMs > this.dependencies.timers.nowMs()) {
                this.armWake(stream, step.untilMs);
                return;
            }
            else {
                atMs = step.untilMs;
            }
            step = computeEdgeOrderStreamStep(stream, atMs, this.limits);
        }
        clearWake(stream);
    }

    private armWake(stream: EdgeOrderReceivedStream<Message>, atMs: number): void {
        clearWake(stream);
        stream.wake = { atMs, cancel: scheduleAtDeadline(this.dependencies.timers, atMs, () => this.release(stream)) };
    }

    private takeStep(
        stream: EdgeOrderReceivedStream<Message>,
        step: Exclude<EdgeOrderStreamStep<Message>, { kind: 'rest' | 'wait'; }>,
        atMs: number
    ): void {
        if (step.kind === 'hand-over' || step.kind === 'expire') {
            this.takeHeld(stream, step.held);
        }
        else {
            stream.nextPosition = step.nextPosition;
        }
        if (step.kind === 'hand-over') {
            const lateByMs = Math.max(0, this.dependencies.timers.nowMs() - atMs);
            this.dependencies.handOver(step.held.message, stream.origin, lateByMs);
        }
        else if (step.kind === 'expire') {
            this.expiredMessages += 1;
            const { position } = step.held.stamp;
            this.reportGap(stream, { fromPosition: position, toPosition: position, reason: 'held-message-expired' });
        }
        else if (step.kind === 'skip') {
            this.reportGap(stream, {
                fromPosition: step.fromPosition,
                toPosition: step.nextPosition - 1,
                reason: step.reason
            });
        }
    }

    private takeHeld(stream: EdgeOrderReceivedStream<Message>, held: EdgeOrderHeldMessage<Message>): void {
        stream.held.delete(held.stamp.position);
        stream.heldBytes -= held.byteLength;
        stream.nextPosition = held.stamp.position + 1;
        this.heldMessages -= 1;
    }

    private reportGap(
        stream: EdgeOrderReceivedStream<Message>,
        positions: Pick<RallarMessageOrderGap, 'fromPosition' | 'toPosition' | 'reason'>
    ): void {
        this.dependencies.reportGap({ ...stream.origin, ...positions });
    }
}

function clearWake<Message>(stream: EdgeOrderReceivedStream<Message>): void {
    stream.wake?.cancel();
    stream.wake = undefined;
}
