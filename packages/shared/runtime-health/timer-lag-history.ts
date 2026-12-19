import { retainNewest } from '@shared/cache/retain-newest.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import { startTimerLagSampling, type TimerLagWindow } from './start-timer-lag-sampling.ts';

export namespace TimerLagHistory {
    export interface Input {
        readonly timers: Timers;
        /** The fixed tick whose lateness is kept: a delay shorter than this between two ticks goes unseen. */
        readonly tickIntervalMs: number;
        /** The late ticks kept; a window that began before the newest one dropped states no delay. */
        readonly capacity: number;
    }
}

/** When a late tick was due and when it ran: the event loop was held for the time between. */
interface TimerLagSpan {
    readonly dueAtMs: number;
    readonly ranAtMs: number;
}

/**
 * Ticks on a fixed interval while started and keeps each late tick, so a window on the timers' clock can state how
 * long the event loop held its timers inside it: a step slow by that much waited for the loop, not for its work.
 */
export class TimerLagHistory {
    readonly #input: TimerLagHistory.Input;
    /** By run, oldest first; trimmed to `capacity` once it holds twice that. */
    #spans: TimerLagSpan[] = [];
    /** Every late tick since then is kept: the start, then the run of the newest one dropped; none while stopped. */
    #completeFromMs = Number.POSITIVE_INFINITY;
    #stop: (() => void) | undefined;

    constructor(input: TimerLagHistory.Input) {
        if (!Number.isSafeInteger(input.capacity) || input.capacity < 1) {
            throw new Error('capacity must be a positive safe integer');
        }
        this.#input = input;
    }

    /** Ticks until `signal` aborts or `stop`; a start while ticking begins a fresh history. */
    start(signal: AbortSignal): void {
        this.stop();
        if (signal.aborted) {
            return;
        }
        this.#spans = [];
        this.#completeFromMs = this.#input.timers.nowMs();
        const stopSampling = startTimerLagSampling({
            timers: this.#input.timers,
            tickIntervalMs: this.#input.tickIntervalMs,
            // Every tick closes its own window, so each late tick is kept with its own due time.
            windowMs: 0,
            onWindow: (window) => this.#record(window)
        });
        const stop = (): void => {
            stopSampling();
            signal.removeEventListener('abort', stop);
            this.#stop = undefined;
            this.#completeFromMs = Number.POSITIVE_INFINITY;
        };
        signal.addEventListener('abort', stop, { once: true });
        this.#stop = stop;
    }

    stop(): void {
        this.#stop?.();
    }

    /** How long the event loop held its timers inside `[startMs, endMs]`; undefined where the history is incomplete. */
    summarizeDurationMs(startMs: number, endMs: number): number | undefined {
        if (startMs < this.#completeFromMs) {
            return undefined;
        }
        let durationMs = 0;
        for (let index = this.#findFirstRunAfter(startMs); index < this.#spans.length; index += 1) {
            const span = this.#spans[index]!;
            if (span.dueAtMs >= endMs) {
                break;
            }
            durationMs += Math.min(span.ranAtMs, endMs) - Math.max(span.dueAtMs, startMs);
        }
        return durationMs;
    }

    #record(window: TimerLagWindow): void {
        if (window.maxLagMs <= 0) {
            return;
        }
        this.#spans.push({ dueAtMs: window.endedAtMs - window.maxLagMs, ranAtMs: window.endedAtMs });
        if (this.#spans.length >= 2 * this.#input.capacity) {
            const { retained, displaced } = retainNewest(this.#spans, this.#input.capacity);
            this.#spans = [...retained];
            this.#completeFromMs = displaced.at(-1)!.ranAtMs;
        }
    }

    #findFirstRunAfter(atMs: number): number {
        let low = 0;
        let high = this.#spans.length;
        while (low < high) {
            const middle = Math.floor((low + high) / 2);
            if (this.#spans[middle]!.ranAtMs > atMs) {
                high = middle;
            }
            else {
                low = middle + 1;
            }
        }
        return low;
    }
}
