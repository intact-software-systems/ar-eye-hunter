import { LatestRepository } from './LatestRepository.ts';

export namespace AtMostOnceRuns {
    export interface Config {
        /** Past it the key settled or seen first is forgotten; a run in progress is never forgotten. */
        readonly maxKeys: number;
    }

    /** What a key's caller does now: run it, leave it to the run that is done, or wait for the run in progress. */
    export type Turn =
        | Readonly<{ kind: 'run'; }>
        | Readonly<{ kind: 'done'; }>
        | Readonly<{ kind: 'running'; settled: Promise<void>; }>;
}

interface AtMostOnceRun {
    waiting: PromiseWithResolvers<void> | undefined;
}

const RUN: AtMostOnceRuns.Turn = { kind: 'run' };
const DONE: AtMostOnceRuns.Turn = { kind: 'done' };

/**
 * Runs each key at most once. While its run is in progress a caller gets a promise that settles when the run
 * finishes, and asks again. A key may also be noted as seen, which runs once like any other. Runs in progress are
 * held apart from the bounded keys, so none is forgotten and every waiter settles: they number at most the runs the
 * callers hold open. Past `maxKeys` the key done or seen first is forgotten and may run again.
 */
export class AtMostOnceRuns<K> {
    private readonly running = new Map<K, AtMostOnceRun>();
    private readonly settled: LatestRepository<K, 'seen' | 'done'>;

    constructor(config: AtMostOnceRuns.Config) {
        this.settled = new LatestRepository({ maxEntries: config.maxKeys });
    }

    /** A `run` turn marks the key in progress: its caller owes one `finish`. */
    begin(key: K): AtMostOnceRuns.Turn {
        const run = this.running.get(key);
        if (run !== undefined) {
            run.waiting ??= Promise.withResolvers<void>();
            return { kind: 'running', settled: run.waiting.promise };
        }
        if (this.settled.read(key) === 'done') {
            return DONE;
        }
        this.running.set(key, { waiting: undefined });
        return RUN;
    }

    finish(key: K): void {
        const run = this.running.get(key);
        this.running.delete(key);
        this.settled.set(key, 'done');
        run?.waiting?.resolve();
    }

    /** Remembers a key as seen, unless it is already known. */
    note(key: K): void {
        if (!this.isKnown(key)) {
            this.settled.set(key, 'seen');
        }
    }

    /** Whether the key was seen or begun and is still held. */
    isKnown(key: K): boolean {
        return this.running.has(key) || this.settled.read(key) !== undefined;
    }
}
