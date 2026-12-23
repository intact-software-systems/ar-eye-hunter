import type { Timers } from '@shared/resilience/timers.ts';
import { startDrainableRepeating } from '@shared/resilience/timing/start-drainable-repeating.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    HELD_WS_CONNECTION_PAGE_LIMIT,
    type HeldWsConnectionVersion,
    type NewerWsConnection,
    type NewerWsConnectionReader
} from '../../client-state/connection-holder/newer-ws-connection-reader.ts';

/**
 * The longest an older socket stays open when no claim for its session ever arrives, a read aside. It is a second
 * line: a claim closes the socket within milliseconds, so the interval weighs that rare case against a read of every
 * held session.
 */
const RECONCILIATION_INTERVAL_MS = 15_000;

export interface NewerWsConnectionReconciliationInput {
    readonly newerConnections: NewerWsConnectionReader;
    readonly getHeldVersions: () => readonly HeldWsConnectionVersion[];
    readonly onNewer: (newer: NewerWsConnection) => void;
    readonly timers: Timers;
    readonly onFailure: (error: Error) => void;
}

/**
 * Each interval, one pass at a time, finds the sessions this process still acts for that went on in a newer
 * connection. A page that cannot be read is reported and says nothing about its sessions; the other pages are still
 * read. Stop resolves once the pass in flight settles.
 */
export function startNewerWsConnectionReconciliation(input: NewerWsConnectionReconciliationInput): () => Promise<void> {
    return startDrainableRepeating({
        timers: input.timers,
        intervalMs: RECONCILIATION_INTERVAL_MS,
        firstRun: 'after-interval',
        retryBackoff: { baseMs: RECONCILIATION_INTERVAL_MS, maxMs: RECONCILIATION_INTERVAL_MS },
        onFailure: input.onFailure,
        run: async (stopping) => await reconcileHeldVersions(input, stopping)
    });
}

async function reconcileHeldVersions(
    { newerConnections, getHeldVersions, onNewer }: NewerWsConnectionReconciliationInput,
    stopping: AbortSignal
): Promise<void> {
    const held = getHeldVersions();
    const failures: Error[] = [];
    for (let from = 0; from < held.length && !stopping.aborted; from += HELD_WS_CONNECTION_PAGE_LIMIT) {
        try {
            const page = held.slice(from, from + HELD_WS_CONNECTION_PAGE_LIMIT);
            (await newerConnections.readNewerConnections(page)).forEach(onNewer);
        }
        catch (error) {
            failures.push(toError(error));
        }
    }
    if (failures.length > 0) {
        throw new AggregateError(failures, `${failures.length} pages of held sessions were not read`, {
            cause: failures[0]
        });
    }
}
