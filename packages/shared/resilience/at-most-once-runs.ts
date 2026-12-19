import { LatestRepository } from '../cache/LatestRepository.ts';

export namespace AtMostOnceRuns {
    export interface Config {
        /** Past it the key begun first is forgotten, whatever its run's state. */
        readonly maxKeys: number;
    }

    /** What a key's caller does now: run it, leave it to the run that is done, or wait for the run in progress. */
    export type Turn =
        | Readonly<{ kind: 'run'; }>
        | Readonly<{ kind: 'done'; }>
        | Readonly<{ kind: 'running'; settled: Promise<void>; }>;

    export type Outcome = 'done' | 'failed';
}

type AtMostOnceRun =
    | Readonly<{ kind: 'done' | 'failed'; }>
    | { readonly kind: 'running'; waiting: PromiseWithResolvers<void> | undefined; };

const RUN: AtMostOnceRuns.Turn = { kind: 'run' };
const DONE: AtMostOnceRuns.Turn = { kind: 'done' };

/**
 * Runs each key to a done outcome at most once. A key runs one at a time: while its run is in progress a caller gets
 * a promise that settles when the run finishes, either way, and asks again. A failed run lets the key run again and
 * still counts as begun. It holds at most `maxKeys` keys; a forgotten key may run again, and one forgotten while its
 * run is in progress may run beside it.
 */
export class AtMostOnceRuns<K> {
    private readonly runs: LatestRepository<K, AtMostOnceRun>;

    constructor(config: AtMostOnceRuns.Config) {
        this.runs = new LatestRepository<K, AtMostOnceRun>({ maxEntries: config.maxKeys });
    }

    /** A `run` turn marks the key in progress: its caller owes one `finish`. */
    begin(key: K): AtMostOnceRuns.Turn {
        const run = this.runs.read(key);
        if (run?.kind === 'done') {
            return DONE;
        }
        if (run?.kind === 'running') {
            run.waiting ??= Promise.withResolvers<void>();
            return { kind: 'running', settled: run.waiting.promise };
        }
        this.runs.set(key, { kind: 'running', waiting: undefined });
        return RUN;
    }

    finish(key: K, outcome: AtMostOnceRuns.Outcome): void {
        const run = this.runs.read(key);
        this.runs.set(key, { kind: outcome });
        if (run?.kind === 'running') {
            run.waiting?.resolve();
        }
    }

    /** Whether a run of the key began and is still held, whatever came of it. */
    isBegun(key: K): boolean {
        return this.runs.read(key) !== undefined;
    }
}
