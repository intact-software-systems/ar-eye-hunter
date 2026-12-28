import type { Timers } from '@shared/resilience/timers.ts';
import { scheduleAtDeadline } from '@shared/resilience/timing/schedule-at-deadline.ts';

interface HeldUnit<Unit> {
    readonly unit: Unit;
    readonly releaseAtMs: number;
    /** Counts the units in the order they were held. */
    readonly heldOrder: number;
}

/**
 * The units a relay holds until the time its link gave each of them. A unit leaves in the order of its release
 * time, and units with the same release time leave in the order they were held, so a stream's bytes, whose release
 * times never decrease, leave in their own order. A unit is never released before its time: a timer that fires
 * early is armed again. A unit due when it is held leaves within that call, so an unimpaired relay adds no timer.
 * `release` may hold, take or discard units itself.
 *
 * `scheduleAtDeadline` owns the one timer, so a release time further off than a native timer can wait is reached
 * in steps. The order is kept here: `BoundedDueSchedule` holds keyed entries under a capacity and scans all of them
 * for each one it hands out, where a relay holds any number of unkeyed units and releases them by the thousand.
 */
export class NetworkImpairmentHeldUnits<Unit> {
    readonly #timers: Timers;
    readonly #release: (unit: Unit) => void;
    /** In release order. */
    readonly #held: HeldUnit<Unit>[] = [];
    #heldCount = 0;
    #cancelTimer: (() => void) | undefined = undefined;
    #timerDueAtMs = Infinity;

    /** `release` runs once for each held unit, at or after its time, unless the unit is taken or discarded first. */
    constructor(timers: Timers, release: (unit: Unit) => void) {
        this.#timers = timers;
        this.#release = release;
    }

    hold(unit: Unit, releaseAtMs: number): void {
        this.#heldCount += 1;
        this.#held.splice(this.#computeIndexAfter(releaseAtMs), 0, { unit, releaseAtMs, heldOrder: this.#heldCount });
        this.#releaseDueUnits();
    }

    getUnitCount(): number {
        return this.#held.length;
    }

    /** Hands over every held unit unreleased, in the order they were held, and leaves no timer behind. */
    takeAll(): readonly Unit[] {
        const taken = this.#held.splice(0).sort((left, right) => left.heldOrder - right.heldOrder);
        this.#disarmTimer();
        return taken.map(({ unit }) => unit);
    }

    /** Forgets every held unit without releasing it, and leaves no timer behind. */
    discard(): void {
        this.takeAll();
    }

    #releaseDueUnits(): void {
        const nowMs = this.#timers.nowMs();
        for (let first = this.#held[0]; first !== undefined && first.releaseAtMs <= nowMs; first = this.#held[0]) {
            this.#held.shift();
            this.#release(first.unit);
        }
        this.#armTimer();
    }

    /** Leaves one timer armed for the earliest held unit, or none when nothing is held. */
    #armTimer(): void {
        const first = this.#held[0];
        if (first !== undefined && first.releaseAtMs === this.#timerDueAtMs) {
            return;
        }
        this.#disarmTimer();
        if (first === undefined) {
            return;
        }
        this.#timerDueAtMs = first.releaseAtMs;
        this.#cancelTimer = scheduleAtDeadline(this.#timers, first.releaseAtMs, () => {
            this.#timerDueAtMs = Infinity;
            this.#cancelTimer = undefined;
            this.#releaseDueUnits();
        });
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
