import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { createSimulatedCrypto } from './simulated-crypto.ts';
import type { SimulatedProcessor } from './simulated-processor.ts';
import type { VirtualClock } from './virtual-clock.ts';

/** What the code of one page or of the server finds in place of the machine's clock, timers and randomness. */
export type SimulatedGlobals = Record<string, SimulatedGlobal>;
/** One such global, or a value that code hands to one. A function or a class is an object here. */
export type SimulatedGlobal = object | string | number | boolean | null | undefined;

/** Browsers and Node alike let at least this pass before a timer runs, so a loop of zero delays still ends. */
const SHORTEST_TIMER_MS = 1;
/** Both run a timer at once whose delay is longer than this or no number. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/** One page or the server: its own timers and randomness on the room's one clock. Once closed, none of its tasks runs. */
export class SimulatedRealm {
    readonly name: string;
    readonly clock: VirtualClock;
    readonly random: () => number;
    readonly globals: SimulatedGlobals;
    private isClosed = false;
    private processor: SimulatedProcessor | undefined;

    constructor(name: string, clock: VirtualClock, seed: number) {
        this.name = name;
        this.clock = clock;
        this.random = createSeededRandom(seed);
        this.globals = this.createGlobals();
    }

    close(): void {
        this.isClosed = true;
    }

    getIsClosed(): boolean {
        return this.isClosed;
    }

    /** From now on this page's work takes time; without a processor it takes none. */
    startProcessor(processor: SimulatedProcessor): void {
        this.processor = processor;
    }

    /** Something from outside has arrived: the page turns to it at once, or when its processor is free. */
    arrive(run: () => void): void {
        if (this.processor === undefined) {
            run();
        }
        else {
            this.processor.run(() => {
                if (!this.isClosed) {
                    run();
                }
            });
        }
    }

    schedule(delayMs: number, run: () => void): () => void {
        let isCancelled = false;
        const runUnlessEnded = () => {
            if (!this.isClosed && !isCancelled) {
                run();
            }
        };
        const cancel = this.clock.schedule(delayMs, () => {
            if (this.processor === undefined) {
                runUnlessEnded();
            }
            else {
                this.processor.run(runUnlessEnded);
            }
        });
        return () => {
            isCancelled = true;
            cancel();
        };
    }

    private createGlobals(): SimulatedGlobals {
        const { clock, random } = this;
        const originMs = clock.nowMs();
        const crypto = createSimulatedCrypto(random);
        const math = Object.create(Math, Object.getOwnPropertyDescriptors(Math)) as Math;
        math.random = random;
        return {
            ...this.createTimers(),
            Date: createSimulatedDate(clock),
            Temporal: createSimulatedTemporal(clock),
            Math: math,
            AbortSignal: createSimulatedAbortSignal(this),
            MessageChannel: createSimulatedMessageChannel(this),
            SubtleCrypto: crypto.SubtleCrypto,
            crypto,
            performance: {
                timeOrigin: originMs,
                now: () => clock.nowMs() - originMs,
                mark: () => undefined,
                measure: () => undefined
            }
        };
    }

    private createTimers(): SimulatedGlobals {
        const setTimer =
            (repeats: boolean) =>
            (run: (...values: SimulatedGlobal[]) => void, delayMs = 0, ...values: SimulatedGlobal[]) =>
                new SimulatedTimer(this, {
                    run: () => run(...values),
                    delayMs: delayMs >= SHORTEST_TIMER_MS && delayMs <= LONGEST_TIMER_MS ? delayMs : SHORTEST_TIMER_MS,
                    repeats
                });
        const clearTimer = (timer: SimulatedTimer | undefined) => timer?.cancel();
        return {
            setTimeout: setTimer(false),
            setInterval: setTimer(true),
            setImmediate: (run: (...values: SimulatedGlobal[]) => void, ...values: SimulatedGlobal[]) =>
                this.schedule(0, () => run(...values)),
            clearTimeout: clearTimer,
            clearInterval: clearTimer
        };
    }
}

/** Holds what both Node and a browser let code do with the answer of `setTimeout`. */
class SimulatedTimer {
    private cancelTask: () => void;

    constructor(
        realm: SimulatedRealm,
        timer: { readonly run: () => void; readonly delayMs: number; readonly repeats: boolean; }
    ) {
        const arm = (): () => void =>
            realm.schedule(timer.delayMs, () => {
                if (timer.repeats) {
                    this.cancelTask = arm();
                }
                timer.run();
            });
        this.cancelTask = arm();
    }

    cancel(): void {
        this.cancelTask();
    }

    ref(): this {
        return this;
    }

    unref(): this {
        return this;
    }

    hasRef(): boolean {
        return true;
    }
}

function createSimulatedDate(clock: VirtualClock): DateConstructor {
    return class extends Date {
        constructor(...values: [] | [number | string | Date]) {
            super(...(values.length === 0 ? [clock.nowMs()] : values) as [number]);
        }

        static override now(): number {
            return Math.floor(clock.nowMs());
        }

        /** A date the database read is one of the machine's own. */
        static [Symbol.hasInstance](value: SimulatedGlobal): boolean {
            return Object.prototype.toString.call(value) === '[object Date]';
        }
    } as DateConstructor;
}

function createSimulatedTemporal(clock: VirtualClock): typeof Temporal {
    const instant = () => Temporal.Instant.fromEpochMilliseconds(Math.floor(clock.nowMs()));
    const now = {
        instant,
        timeZoneId: () => 'UTC',
        zonedDateTimeISO: (timeZone = 'UTC') => instant().toZonedDateTimeISO(timeZone),
        plainDateTimeISO: (timeZone = 'UTC') => instant().toZonedDateTimeISO(timeZone).toPlainDateTime(),
        plainDateISO: (timeZone = 'UTC') => instant().toZonedDateTimeISO(timeZone).toPlainDate(),
        plainTimeISO: (timeZone = 'UTC') => instant().toZonedDateTimeISO(timeZone).toPlainTime()
    };
    return Object.create(Temporal, { Now: { value: now } }) as typeof Temporal;
}

function createSimulatedAbortSignal(realm: SimulatedRealm): typeof AbortSignal {
    const timeout = (delayMs: number): AbortSignal => {
        const controller = new AbortController();
        realm.schedule(delayMs, () => controller.abort(new DOMException('signal timed out', 'TimeoutError')));
        return controller.signal;
    };
    return new Proxy(AbortSignal, {
        get: (target, property) => property === 'timeout' ? timeout : Reflect.get(target, property, target)
    });
}

/** Two ports whose messages arrive in a task of their own, which is all that the page's yielding needs. */
function createSimulatedMessageChannel(realm: SimulatedRealm): object {
    class SimulatedPort extends EventTarget {
        other: SimulatedPort | undefined;
        onmessage: ((event: MessageEvent) => void) | null = null;

        postMessage(data: SimulatedGlobal): void {
            realm.schedule(0, () => {
                const event = new MessageEvent('message', { data });
                this.other?.onmessage?.(event);
                this.other?.dispatchEvent(event);
            });
        }

        start(): void {}

        close(): void {
            this.other = undefined;
        }
    }
    return class {
        readonly port1 = new SimulatedPort();
        readonly port2 = new SimulatedPort();

        constructor() {
            this.port1.other = this.port2;
            this.port2.other = this.port1;
        }
    };
}
