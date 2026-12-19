import { SingleFlight } from '../resilience/single-flight.ts';
import { LatestRepository } from './LatestRepository.ts';

export namespace AtMostOnceRuns {
    export interface Config {
        /** Past it the key done or seen first is forgotten; a run in progress is never forgotten. */
        readonly maxKeys: number;
    }
}

/**
 * Runs each key at most once. A caller of a key whose run is in progress joins that run and settles when it does; a
 * caller of a key done runs nothing. A key may also be noted as seen, which runs once like any other. Runs in progress
 * are a `SingleFlight`, held apart from the bounded keys, so none is forgotten and every waiter settles. Past `maxKeys`
 * the key done or seen first is forgotten and may run again.
 */
export class AtMostOnceRuns<K> {
    private readonly running = new SingleFlight<K, void>();
    private readonly settled: LatestRepository<K, 'seen' | 'done'>;

    constructor(config: AtMostOnceRuns.Config) {
        this.settled = new LatestRepository({ maxEntries: config.maxKeys });
    }

    /** Runs `start` unless the key is done; the key is done once `start` settles, either way. */
    async run(key: K, start: () => Promise<void>): Promise<void> {
        if (!this.running.isInFlight(key) && this.settled.read(key) === 'done') {
            return;
        }
        await this.running.run(key, async () => {
            try {
                await start();
            }
            finally {
                this.settled.set(key, 'done');
            }
        });
    }

    /** Remembers a key as seen, unless it is already known. */
    note(key: K): void {
        if (!this.isKnown(key)) {
            this.settled.set(key, 'seen');
        }
    }

    /** Whether the key was seen or begun and is still held. */
    isKnown(key: K): boolean {
        return this.running.isInFlight(key) || this.settled.read(key) !== undefined;
    }
}
