import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isApiJsonObject, type ApiJsonValue } from '../../../../packages/shared/api/api-json-value.ts';

// #1194 final0, replica C. Each maximum is placed at the end of its sample
// relative to the first closing GET. This approximates occupancy, not exact task order.
const closingStalls = [
    [7556, 1017],
    [8971, 954],
    [10504, 1069],
    [12416, 1862],
    [13578, 1112],
    [15312, 1684],
    [17356, 1406],
    [18977, 1571],
    [20076, 1041],
    [21727, 862],
    [22790, 1013],
    [24191, 657],
    [25223, 218]
] as const;

export function replayClosingStalls(directory: string): void {
    const path = join(directory, 'formation-stalls.jsonl');
    writeFileSync(path, '', { flag: 'wx', mode: 0o600 });
    const signal = new Int32Array(new SharedArrayBuffer(4));
    for (const [endMs, requestedMs] of closingStalls) {
        setTimeout(() => {
            const atEpochMs = Date.now();
            const started = performance.now();
            Atomics.wait(signal, 0, 0, requestedMs);
            const heldMs = performance.now() - started;
            appendFileSync(path, JSON.stringify({ atEpochMs, requestedMs, heldMs }) + '\n');
        }, endMs - requestedMs);
    }
}

interface StallExposure {
    readonly completed: number;
    readonly maxDriftMs: number;
}

export function measureClosingStalls(
    events: readonly ApiJsonValue[],
    origin: number | null,
    cleanup: number | null
): StallExposure | null {
    if (origin === null || cleanup === null || events.length !== closingStalls.length) {
        return null;
    }
    let maxDriftMs = 0;
    let last = origin;
    for (const [i, event] of events.entries()) {
        if (!isApiJsonObject(event)) {
            return null;
        }
        const { atEpochMs, requestedMs, heldMs } = event;
        const [end, duration] = closingStalls[i];
        if (
            typeof atEpochMs !== 'number' || typeof heldMs !== 'number' || requestedMs !== duration ||
            atEpochMs < last - 2 || heldMs < duration - 2 || atEpochMs + heldMs >= cleanup
        ) {
            return null;
        }
        last = atEpochMs + heldMs;
        maxDriftMs = Math.max(maxDriftMs, Math.abs(atEpochMs - origin - (end - duration)));
    }
    return { completed: events.length, maxDriftMs };
}
