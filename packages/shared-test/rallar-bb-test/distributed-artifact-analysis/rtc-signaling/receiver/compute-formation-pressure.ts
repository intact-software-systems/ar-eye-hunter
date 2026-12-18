import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '../../../../../shared/api/api-json-value.ts';
import { isNonnegativeInteger } from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { computeDurationSummary, type DurationSummary } from '../../mixed-rtc/timing/compute-duration-summary.ts';
import { decodeRtcPoolObservation } from '../decode-rtc-pool-observation.ts';
import { decodeEventLoopLagSample } from '../decode-rtc-timing.ts';

interface PressureWindow {
    readonly marker: ApiJsonValue;
    readonly events: readonly ApiJsonValue[];
    readonly firstCleanupAtEpochMs: number | null;
    readonly treatment: { readonly mode: 'delay'; readonly delayMs: number; } | {
        readonly mode: 'load';
        readonly limit: number;
        readonly concurrency: number;
    };
    readonly timings: readonly ApiJsonObject[];
    readonly pool: readonly ApiJsonValue[];
}

interface FormationPressure {
    readonly mode: 'delay' | 'load';
    readonly firstStartAfterOpeningMs: number | null;
    readonly lastReleaseAfterFirstStartMs: number | null;
    readonly peakHeld: number;
    readonly started: number;
    readonly verified: number;
    readonly failed: number;
    readonly aborted: number;
    readonly unfinished: number;
    readonly heldMs: DurationSummary | null;
    readonly handlerMs: DurationSummary | null;
    readonly eventLoopMaxLagMs: DurationSummary;
    readonly transactionWaitMs: DurationSummary;
}

interface FormationMarker {
    readonly openingAtEpochMs: number;
    readonly armedAtEpochMs: number;
}

function readMarker(marker: ApiJsonValue): FormationMarker | null {
    if (marker === null) {
        return null;
    }
    if (
        !isApiJsonObject(marker) || !isNonnegativeInteger(marker.openingAtEpochMs) ||
        !isNonnegativeInteger(marker.armedAtEpochMs) || marker.armedAtEpochMs < marker.openingAtEpochMs
    ) {
        throw new Error('Invalid formation activation');
    }
    return { openingAtEpochMs: marker.openingAtEpochMs, armedAtEpochMs: marker.armedAtEpochMs };
}

// These are concurrent observations on this replica, not a join to individual requests.
function concurrentWork(
    input: PressureWindow,
    first: number | null
): Pick<FormationPressure, 'transactionWaitMs' | 'eventLoopMaxLagMs'> {
    const end = input.firstCleanupAtEpochMs;
    const waits: number[] = [];
    const lag: number[] = [];
    if (first !== null && end !== null) {
        for (const row of input.pool) {
            const lease = decodeRtcPoolObservation(row);
            if (lease?.kind === 'transaction' && lease.at >= first && lease.at < end) {
                waits.push(lease.ms);
            }
        }
        for (const row of input.timings) {
            const sample = decodeEventLoopLagSample(row);
            if (sample && sample.atEpochMs - sample.durationMs >= first && sample.atEpochMs < end) {
                lag.push(sample.details.maxLagMs);
            }
        }
    }
    return { transactionWaitMs: computeDurationSummary(waits), eventLoopMaxLagMs: computeDurationSummary(lag) };
}

function checkTreatment(event: ApiJsonObject, treatment: PressureWindow['treatment']): void {
    if (treatment.mode === 'delay') {
        if (event.delayMs !== treatment.delayMs || typeof event.aborted !== 'boolean') {
            throw new Error('Invalid formation hold');
        }
        return;
    }
    const { status } = event;
    if (
        event.kind === 'started'
            ? status !== null
            : !isNonnegativeInteger(status) || status > 599 || (status !== 0 && status < 100)
    ) {
        throw new Error('Invalid formation response status');
    }
}

// Count only complete observations before cleanup. An aborted hold is still
// measurable on the server. For replayed reads require an actual HTTP 200.
export function computeFormationPressure(input: PressureWindow): FormationPressure {
    const { events, firstCleanupAtEpochMs, treatment } = input;
    const marker = readMarker(input.marker);
    const active = new Map<number, number>();
    const durations: number[] = [];
    let aborted = 0, failed = 0, peakHeld = 0, started = 0;
    let first: number | null = null;
    let lastRelease: number | null = null;
    for (const event of events) {
        if (!isApiJsonObject(event) || !marker || firstCleanupAtEpochMs === null) {
            throw new Error('Missing formation window evidence');
        }
        const { kind, ordinal, atEpochMs } = event;
        if (!isNonnegativeInteger(ordinal) || !isNonnegativeInteger(atEpochMs) || atEpochMs < marker.armedAtEpochMs) {
            throw new Error('Invalid formation event');
        }
        if (atEpochMs >= firstCleanupAtEpochMs) {
            continue;
        }
        checkTreatment(event, treatment);
        if (kind === 'started') {
            if (ordinal !== started + 1) {
                throw new Error('Missing or duplicate formation start');
            }
            if (treatment.mode === 'load' && (ordinal > treatment.limit || active.size >= treatment.concurrency)) {
                throw new Error('Formation load exceeded its bounds');
            }
            started++;
            first ??= atEpochMs;
            active.set(ordinal, atEpochMs);
            peakHeld = Math.max(peakHeld, active.size);
            continue;
        }
        const start = active.get(ordinal);
        const minimum = treatment.mode === 'delay' ? treatment.delayMs - 2 : 0;
        if (kind !== 'released' || start === undefined || atEpochMs - start < minimum) {
            throw new Error('Unmatched or short formation response');
        }
        active.delete(ordinal);
        lastRelease = Math.max(lastRelease ?? 0, atEpochMs);
        if (treatment.mode === 'load' && event.status !== 200) {
            failed++;
            continue;
        }
        durations.push(atEpochMs - start);
        if (treatment.mode === 'delay' && event.aborted) {
            aborted++;
        }
    }
    const summary = computeDurationSummary(durations);
    return {
        mode: treatment.mode,
        firstStartAfterOpeningMs: first !== null && marker ? first - marker.openingAtEpochMs : null,
        lastReleaseAfterFirstStartMs: first !== null && lastRelease !== null ? lastRelease - first : null,
        peakHeld,
        started,
        failed,
        aborted,
        unfinished: active.size,
        verified: durations.length,
        heldMs: treatment.mode === 'delay' ? summary : null,
        handlerMs: treatment.mode === 'load' ? summary : null,
        ...concurrentWork(input, first)
    };
}
