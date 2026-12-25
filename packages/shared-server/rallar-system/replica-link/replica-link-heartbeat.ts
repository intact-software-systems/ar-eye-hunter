import type { Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import type { ReplicaLinkTiming } from './replica-link-state.ts';

export namespace ReplicaLinkHeartbeat {
    export interface Input {
        readonly timers: Timers;
        readonly timing: Pick<ReplicaLinkTiming, 'heartbeatIntervalMs' | 'heartbeatTimeoutMs'>;
        readonly sendPing: (sentAtMs: number) => void;
        /** Called once, when nothing was heard from the peer for the heartbeat timeout. */
        readonly onSilent: () => void;
    }
}

/**
 * The heartbeat of one connection while it carries a link, from `start` to `stop`: it pings the peer,
 * measures the round trip, and says when the peer has been silent for the timeout.
 */
export class ReplicaLinkHeartbeat {
    private readonly input: ReplicaLinkHeartbeat.Input;
    private lastHeardAtMs = 0;
    private stopPings: (() => void) | undefined;
    private cancelSilenceCheck: (() => void) | undefined;
    private roundTripMs: number | undefined;
    /** When this end sent the pings that no pong has answered, oldest first. */
    private unansweredPingsSentAtMs: number[] = [];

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
            firstRun: 'after-interval',
            run: () => this.sendPing()
        });
    }

    /** The last measured round trip; undefined until the first pong returns. */
    getRoundTripMs(): number | undefined {
        return this.roundTripMs;
    }

    recordPing(): void {
        this.lastHeardAtMs = this.input.timers.nowMs();
    }

    /**
     * The round trip is measured from a ping this end sent to the first pong that returns its time. A pong that
     * names no such ping, or one already answered, says only that the peer is there.
     */
    recordPong(sentAtMs: number): void {
        this.lastHeardAtMs = this.input.timers.nowMs();
        const answered = this.unansweredPingsSentAtMs.indexOf(sentAtMs);
        if (answered >= 0) {
            this.unansweredPingsSentAtMs.splice(0, answered + 1);
            this.roundTripMs = this.lastHeardAtMs - sentAtMs;
        }
    }

    stop(): void {
        this.stopPings?.();
        this.cancelSilenceCheck?.();
    }

    /** Remembers no ping older than the heartbeat timeout: a pong that late is not measured. */
    private sendPing(): void {
        const nowMs = this.input.timers.nowMs();
        this.unansweredPingsSentAtMs = this.unansweredPingsSentAtMs
            .filter((sentAtMs) => sentAtMs > nowMs - this.input.timing.heartbeatTimeoutMs);
        this.unansweredPingsSentAtMs.push(nowMs);
        this.input.sendPing(nowMs);
    }

    /** One pending check at a time, always for the moment the peer would have been silent for the timeout. */
    private checkSilence(): void {
        const { timers, timing } = this.input;
        const remainingMs = this.lastHeardAtMs + timing.heartbeatTimeoutMs - timers.nowMs();
        if (remainingMs > 0) {
            this.cancelSilenceCheck = timers.schedule(() => this.checkSilence(), remainingMs);
        }
        else {
            this.input.onSilent();
        }
    }
}
