import type { RelicPublicSnapshot } from '@relic-hunters/mod.ts';
import type { RallarGameDeadlineCountdown } from '@shared-web/game/match/rallar-game-deadline-countdown.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import { readRelicRoundClock, readRelicRoundDeadline } from './read-relic-round-clock.ts';

export namespace RelicRoundDeadlineRepair {
    export interface Dependencies {
        readonly timers: Timers;
        readonly countdown: Pick<RallarGameDeadlineCountdown, 'read'>;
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

    observe(snapshot: RelicPublicSnapshot | undefined): void {
        const key = toRoundRepairKey(snapshot);
        if (key === this.key) {
            return;
        }
        this.clear();
        if (!snapshot || !key) {
            return;
        }
        this.key = key;
        this.waitForDeadline(snapshot, snapshot.roundTimeLimitMs);
    }

    /** Reads until a snapshot is observed, for a page that could not read the game when it connected. */
    repeat(): void {
        this.clear();
        this.start('after-interval');
    }

    clear(): void {
        this.cancelDeadline?.();
        this.stopRepeating?.();
        this.cancelDeadline = undefined;
        this.stopRepeating = undefined;
        this.key = '';
    }

    /**
     * A page that never knew the server time in this round may have joined as it began, so the wait is at most its
     * whole length; the round's clock is asked again at each repair interval.
     */
    private waitForDeadline(snapshot: RelicPublicSnapshot, longestWaitMs: number): void {
        const { countdown, timers } = this.dependencies;
        const { remainingMs } = readRelicRoundClock(snapshot, countdown);
        if (remainingMs !== null || longestWaitMs <= this.config.intervalMs) {
            const waitMs = Math.max(0, remainingMs ?? longestWaitMs);
            this.cancelDeadline = timers.schedule(() => this.start('now'), waitMs);
            return;
        }
        this.cancelDeadline = timers.schedule(
            () => this.waitForDeadline(snapshot, longestWaitMs - this.config.intervalMs),
            this.config.intervalMs
        );
    }

    private start(firstRun: 'now' | 'after-interval'): void {
        this.stopRepeating = startRepeating({
            timers: this.dependencies.timers,
            intervalMs: this.config.intervalMs,
            firstRun,
            run: () => this.dependencies.refresh()
        });
    }
}

/** Undefined for a round that waits for no plan. */
function toRoundRepairKey(snapshot: RelicPublicSnapshot | undefined): string | undefined {
    const deadlineEpochMs = readRelicRoundDeadline(snapshot);
    if (!snapshot || deadlineEpochMs === undefined) {
        return undefined;
    }
    const active = snapshot.players.filter((player) => !player.escaped && !player.defeated).length;
    const submitted = snapshot.submittedPlayerIds.length;
    if (active === 0 || submitted >= active) {
        return undefined;
    }
    return [snapshot.roomId, snapshot.createdAtEpochMs, snapshot.round, deadlineEpochMs, active, submitted].join(':');
}
