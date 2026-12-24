import type { Timers } from '@shared/resilience/timers.ts';

interface HeldUnit<Unit> {
    readonly unit: Unit;
    readonly releaseAtMs: number;
}

/** A timer that fires at once would spin; one millisecond is the shortest delay every runtime keeps. */
const MIN_TIMER_DELAY_MS = 1;

/**
 * The units a relay holds until the time its link gave each of them. A unit leaves in the order of its release
 * time, and units with the same release time leave in the order they were held, so a stream's bytes, whose release
 * times never decrease, leave in their own order. A unit is never released before its time: a timer that fires
 * early is armed again. A unit due when it is held leaves within that call, so an unimpaired relay adds no timer.
 */
export class NetworkImpairmentHeldUnits<Unit> {
    readonly #timers: Timers;
    readonly #release: (unit: Unit) => void;
    /** In release order. */
    readonly #held: HeldUnit<Unit>[] = [];
    #cancelTimer: (() => void) | undefined = undefined;
    #timerDueAtMs = Infinity;

    /** `release` runs once for each held unit, at or after its time, unless the unit is discarded first. */
    constructor(timers: Timers, release: (unit: Unit) => void) {
        this.#timers = timers;
        this.#release = release;
    }

    hold(unit: Unit, releaseAtMs: number): void {
        this.#held.splice(this.#computeIndexAfter(releaseAtMs), 0, { unit, releaseAtMs });
        this.#releaseDueUnits();
    }

    getUnitCount(): number {
        return this.#held.length;
    }

    /** Forgets every held unit without releasing it, and leaves no timer behind. */
    discard(): void {
        this.#held.length = 0;
        this.#disarmTimer();
    }

    #releaseDueUnits(): void {
        const nowMs = this.#timers.nowMs();
        for (let first = this.#held[0]; first !== undefined && first.releaseAtMs <= nowMs; first = this.#held[0]) {
            this.#held.shift();
            this.#release(first.unit);
        }
        this.#armTimer(nowMs);
    }

    /** Leaves one timer armed for the earliest held unit, or none when nothing is held. */
    #armTimer(nowMs: number): void {
        const first = this.#held[0];
        if (first !== undefined && first.releaseAtMs === this.#timerDueAtMs) {
            return;
        }
        this.#disarmTimer();
        if (first === undefined) {
            return;
        }
        this.#timerDueAtMs = first.releaseAtMs;
        this.#cancelTimer = this.#timers.schedule(() => {
            this.#timerDueAtMs = Infinity;
            this.#cancelTimer = undefined;
            this.#releaseDueUnits();
        }, Math.max(MIN_TIMER_DELAY_MS, first.releaseAtMs - nowMs));
    }

    #disarmTimer(): void {
        this.#cancelTimer?.();
        this.#cancelTimer = undefined;
        this.#timerDueAtMs = Infinity;
    }

    /** The index after every held unit released at or before `releaseAtMs`. */
    #computeIndexAfter(releaseAtMs: number): number {
        let low = 0;
        let high = this.#held.length;
        while (low < high) {
            const middle = (low + high) >>> 1;
            if (this.#held[middle].releaseAtMs <= releaseAtMs) {
                low = middle + 1;
            }
            else {
                high = middle;
            }
        }
        return low;
    }
}
