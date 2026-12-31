import type { Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import type { ReplicaLinkTiming } from './replica-link-state.ts';
import { ReplicaLinkUnansweredBytes } from './replica-link-unanswered-bytes.ts';

export namespace ReplicaLinkHeartbeat {
    export interface Input {
        readonly timers: Timers;
        readonly timing: Pick<ReplicaLinkTiming, 'heartbeatIntervalMs' | 'heartbeatTimeoutMs'>;
        readonly sendPing: (sentAtMs: number) => void;
        /** `now` pings within `start`; the end whose peer waits for a sign that this end is up needs that. */
        readonly firstPing: 'now' | 'after-interval';
        /** A ping also leaves once this many bytes were sent since the last one, so that a busy link is answered for sooner. */
        readonly pingAfterBytes: number;
        /** Ends the link and stops this heartbeat; called when nothing was heard from the peer for the heartbeat timeout. */
        readonly onSilent: () => void;
    }
}

interface UnansweredPing {
    readonly sentAtMs: number;
    /** All that was sent when the ping left: a pong says the peer has read that much. */
    readonly sentBytes: number;
}

/**
 * The heartbeat of one connection while it carries a link, from `start` to `stop`: it pings the peer,
 * measures the round trip, keeps what this end sent that the peer has not answered for, and says when the
 * peer has been silent for the timeout.
 */
export class ReplicaLinkHeartbeat {
    private readonly input: ReplicaLinkHeartbeat.Input;
    private lastHeardAtMs = 0;
    private stopPings: (() => void) | undefined;
    private cancelSilenceCheck: (() => void) | undefined;
    private roundTripMs: number | undefined;
    /** The pings of this end that no pong has answered, oldest first. */
    private readonly unansweredPings: UnansweredPing[] = [];
    /** What this end sent beside its heartbeats; a pong answers for what was sent before its ping. */
    readonly unanswered = new ReplicaLinkUnansweredBytes();

    constructor(input: ReplicaLinkHeartbeat.Input) {
        this.input = input;
    }

    start(): void {
        const { timers, timing } = this.input;
        this.lastHeardAtMs = timers.nowMs();
        this.cancelSilenceCheck = timers.schedule(() => this.checkSilence(), timing.heartbeatTimeoutMs);
        this.stopPings = startRepeating({
            timers,
            intervalMs: timing.heartbeatIntervalMs,
            firstRun: this.input.firstPing,
            run: () => this.sendPing()
        });
    }

    /** The last measured round trip; undefined until the first pong returns. */
    getRoundTripMs(): number | undefined {
        return this.roundTripMs;
    }

    /** Called once the bytes were handed to the transport: a ping that follows them is answered after they were read. */
    recordSent(senderId: string, bytes: number): void {
        this.unanswered.recordSent(senderId, bytes);
        const pingedBytes = this.unansweredPings.at(-1)?.sentBytes ?? this.unanswered.getAnsweredBytes();
        if (this.unanswered.getSentBytes() - pingedBytes >= this.input.pingAfterBytes) {
            this.sendPing();
        }
    }

    /** Records that the peer sent a ping, a direct message or a notice. */
    recordHeard(): void {
        this.lastHeardAtMs = this.input.timers.nowMs();
    }

    /**
     * The round trip is measured from a ping this end sent to the first pong that returns its time, unless that took
     * longer than the heartbeat timeout; the bytes are answered for however late it is. A pong that names no such
     * ping, or one already answered, says only that the peer is there.
     */
    recordPong(sentAtMs: number): void {
        this.lastHeardAtMs = this.input.timers.nowMs();
        const index = this.unansweredPings.findIndex((ping) => ping.sentAtMs === sentAtMs);
        const answered = this.unansweredPings[index];
        if (answered === undefined) {
            return;
        }
        this.unansweredPings.splice(0, index + 1);
        const roundTripMs = this.lastHeardAtMs - sentAtMs;
        if (roundTripMs < this.input.timing.heartbeatTimeoutMs) {
            this.roundTripMs = roundTripMs;
        }
        this.unanswered.recordAnswered(answered.sentBytes);
    }

    /**
     * Calls `onSilent` and answers true when the peer has been silent for the timeout. The link asks before it takes a
     * frame: after a standstill of this process the waiting frames can be read before the silence check runs (D1488).
     */
    endWhenSilent(): boolean {
        const isSilent = this.computeRemainingMs() <= 0;
        if (isSilent) {
            this.input.onSilent();
        }
        return isSilent;
    }

    stop(): void {
        this.stopPings?.();
        this.cancelSilenceCheck?.();
    }

    private sendPing(): void {
        const nowMs = this.input.timers.nowMs();
        this.unansweredPings.push({ sentAtMs: nowMs, sentBytes: this.unanswered.getSentBytes() });
        this.input.sendPing(nowMs);
    }

    /** One pending check at a time, always for the moment the peer would have been silent for the timeout. */
    private checkSilence(): void {
        if (!this.endWhenSilent()) {
            this.cancelSilenceCheck = this.input.timers.schedule(() => this.checkSilence(), this.computeRemainingMs());
        }
    }

    /** How long the peer may still be silent. */
    private computeRemainingMs(): number {
        return this.lastHeardAtMs + this.input.timing.heartbeatTimeoutMs - this.input.timers.nowMs();
    }
}
