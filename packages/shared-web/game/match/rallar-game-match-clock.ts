import type { RallarConnectionOperations } from '@shared-web/browser/rallar-connection-facade.ts';

/** One time for a match on every page: the server's. It may be read at any moment, connected or not. */
export interface RallarGameMatchClock {
    nowEpochMs(): number;
}

export interface CreateRallarGameMatchClockInput {
    /** The page's reader of the server time; the `rallar` facade is one. */
    readonly server: Pick<RallarConnectionOperations, 'compareDeadline' | 'deadlineAfter'>;
    readonly nowMonotonicMs: () => number;
    /** Read only until the first server reading. */
    readonly nowDeviceEpochMs: () => number;
}

/**
 * Without a server reading the clock runs on from the last one by the device's monotonic clock, so an outage stops no
 * match. It never runs backwards after its first server reading: it stands still until the time has caught up.
 *
 * This is time to play and to draw by. A lease or a deadline is judged by the `rallar` facade, which says when it does
 * not know the time (D1206).
 */
export function createRallarGameMatchClock(input: CreateRallarGameMatchClockInput): RallarGameMatchClock {
    let serverOffsetMs: number | undefined;
    let lastEpochMs = 0;
    return {
        nowEpochMs() {
            const nowMonotonicMs = input.nowMonotonicMs();
            serverOffsetMs = readServerOffsetMs(input.server, nowMonotonicMs, serverOffsetMs);
            if (serverOffsetMs === undefined) {
                return input.nowDeviceEpochMs();
            }
            lastEpochMs = Math.max(lastEpochMs, Math.floor(nowMonotonicMs + serverOffsetMs));
            return lastEpochMs;
        }
    };
}

/**
 * Every reading gives the latest possible server time, so the smallest offset is the closest. One that has fallen
 * behind the earliest possible time is wrong, as after a sleep that stopped the monotonic clock, and is replaced.
 */
function readServerOffsetMs(
    server: CreateRallarGameMatchClockInput['server'],
    nowMonotonicMs: number,
    heldOffsetMs: number | undefined
): number | undefined {
    const latestEpochMs = server.deadlineAfter(0);
    if (latestEpochMs === undefined) {
        return heldOffsetMs;
    }
    const offsetMs = latestEpochMs - nowMonotonicMs;
    if (heldOffsetMs === undefined) {
        return offsetMs;
    }
    const isBehind = server.compareDeadline(Math.floor(nowMonotonicMs + heldOffsetMs)) === 'at-or-after';
    return isBehind ? offsetMs : Math.min(heldOffsetMs, offsetMs);
}
