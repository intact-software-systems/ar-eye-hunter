import type { RelicPublicSnapshot } from '@relic-hunters/mod.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import { readRelicRoundDeadline, type RelicServerClock } from './read-relic-round-clock.ts';

interface RelicRoundRepair {
    readonly key: string;
    readonly deadlineEpochMs: number;
}

export namespace RelicRoundDeadlineRepair {
    export interface Dependencies {
        readonly timers: Timers;
        readonly serverClock: Pick<RelicServerClock, 'deadlineAfter'>;
        refresh(): Promise<void>;
    }
    export interface Config {
        readonly intervalMs: number;
    }
}

/** Owns the deadline and retry timers used to recover missing authoritative round transitions. */
export class RelicRoundDeadlineRepair {
    private readonly dependencies: RelicRoundDeadlineRepair.Dependencies;
    private readonly config: RelicRoundDeadlineRepair.Config;
    private cancelDeadline: (() => void) | undefined;
    private stopRepeating: (() => void) | undefined;
    private key = '';

    constructor(dependencies: RelicRoundDeadlineRepair.Dependencies, config: RelicRoundDeadlineRepair.Config) {
        this.dependencies = dependencies;
        this.config = config;
    }

    observe(snapshot: RelicPublicSnapshot): void {
        const repair = timedOutRoundRepair(snapshot);
        if (repair?.key === this.key) {
            return;
        }
        this.clear();
        if (!repair) {
            return;
        }
        this.key = repair.key;
        this.waitForDeadline(repair.deadlineEpochMs, snapshot.roundTimeLimitMs);
    }

    clear(): void {
        this.cancelDeadline?.();
        this.stopRepeating?.();
        this.cancelDeadline = undefined;
        this.stopRepeating = undefined;
        this.key = '';
    }

    /**
     * Without a server time the round may have just begun, so the wait is at most its whole length; the server time is
     * asked for again at each repair interval.
     */
    private waitForDeadline(deadlineEpochMs: number, longestWaitMs: number): void {
        const { serverClock, timers } = this.dependencies;
        const serverEpochMs = serverClock.deadlineAfter(0);
        if (serverEpochMs !== undefined || longestWaitMs <= this.config.intervalMs) {
            const waitMs = serverEpochMs === undefined ? longestWaitMs : Math.max(0, deadlineEpochMs - serverEpochMs);
            this.cancelDeadline = timers.schedule(() => this.start(), waitMs);
            return;
        }
        this.cancelDeadline = timers.schedule(
            () => this.waitForDeadline(deadlineEpochMs, longestWaitMs - this.config.intervalMs),
            this.config.intervalMs
        );
    }

    private start(): void {
        this.stopRepeating = startRepeating({
            timers: this.dependencies.timers,
            intervalMs: this.config.intervalMs,
            firstRun: 'now',
            run: () => this.dependencies.refresh()
        });
    }
}

function timedOutRoundRepair(snapshot: RelicPublicSnapshot): RelicRoundRepair | undefined {
    const deadlineEpochMs = readRelicRoundDeadline(snapshot);
    if (deadlineEpochMs === undefined) {
        return undefined;
    }
    const active = snapshot.players.filter((player) => !player.escaped && !player.defeated).length;
    const submitted = snapshot.submittedPlayerIds.length;
    if (active === 0 || submitted >= active) {
        return undefined;
    }
    return {
        key: [snapshot.roomId, snapshot.createdAtEpochMs, snapshot.round, deadlineEpochMs, active, submitted].join(':'),
        deadlineEpochMs
    };
}
