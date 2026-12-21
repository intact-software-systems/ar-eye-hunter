import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { ReconnectDelayDatabaseSample } from './compute-reconnect-delay-instants.ts';
import { readReconnectDelayDatabaseSample } from './read-reconnect-delay-database-sample.mts';

/** Every database-observed instant is late by at most this, plus one sample's own reads. */
export const RECONNECT_DELAY_DATABASE_POLL_INTERVAL_MS = 25;

export interface ReconnectDelayDatabasePoll {
    readonly samples: readonly ReconnectDelayDatabaseSample[];
    /** Resolves with the first value `read` answers for a sample taken from now on; rejects after the timeout. */
    waitFor<Value>(
        read: (sample: ReconnectDelayDatabaseSample) => Value | undefined,
        label: string,
        timeoutMs: number
    ): Promise<Value>;
    /** Resolves once the sample in flight has settled; a failed sample rejects here. */
    stop(): Promise<void>;
}

/**
 * Samples the run's database one read at a time until stopped. The old holder is the first holder any sample finds
 * holding the session; its lease is read from then on.
 */
export function startReconnectDelayDatabasePoll(sql: PSqlSql, sessionId: string): ReconnectDelayDatabasePoll {
    const samples: ReconnectDelayDatabaseSample[] = [];
    let stopped = false;
    let failure: Error | undefined;
    const running = (async () => {
        let oldHolderId: string | null = null;
        while (!stopped) {
            const sample = await readReconnectDelayDatabaseSample(sql, { sessionId, oldHolderId });
            samples.push(sample);
            oldHolderId ??= sample.holderGenerations[0]?.holderId ?? null;
            await Bun.sleep(RECONNECT_DELAY_DATABASE_POLL_INTERVAL_MS);
        }
    })();
    running.catch((error) => {
        failure = toError(error);
    });
    return {
        samples,
        waitFor: async (read, label, timeoutMs) => {
            const deadline = Date.now() + timeoutMs;
            for (
                let next = samples.length;
                Date.now() < deadline;
                await Bun.sleep(RECONNECT_DELAY_DATABASE_POLL_INTERVAL_MS)
            ) {
                if (failure !== undefined) {
                    throw new Error(`The database poll failed while waiting for ${label}`, { cause: failure });
                }
                for (; next < samples.length; next += 1) {
                    const value = read(samples[next]!);
                    if (value !== undefined) {
                        return value;
                    }
                }
            }
            throw new Error(`Timed out after ${timeoutMs} ms waiting for ${label}`);
        },
        stop: async () => {
            stopped = true;
            await running;
        }
    };
}
