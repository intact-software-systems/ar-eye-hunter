import { isApiJsonObject, type ApiJsonValue } from '../../../../../shared/api/api-json-value.ts';
import { isNonnegativeInteger } from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { computeDurationSummary, type DurationSummary } from '../../mixed-rtc/timing/compute-duration-summary.ts';

interface PressureWindow {
    readonly marker: ApiJsonValue;
    readonly events: readonly ApiJsonValue[];
    readonly firstCleanupAtEpochMs: number | null;
    readonly delayMs: number;
}

interface FormationPressure {
    readonly firstStartAfterOpeningMs: number | null;
    readonly peakHeld: number;
    readonly started: number;
    readonly verified: number;
    readonly aborted: number;
    readonly unfinished: number;
    readonly heldMs: DurationSummary;
}

// Only complete holds before fleet cleanup count. Aborted clients can leave the
// server waiting, so a measured hold does not establish delivery to the browser.
export function computeFormationPressure(input: PressureWindow): FormationPressure {
    const { events, firstCleanupAtEpochMs, delayMs } = input;
    const marker = readMarker(input.marker);
    const active = new Map<number, number>();
    const durations: number[] = [];
    let aborted = 0;
    let peakHeld = 0;
    let firstStartAfterOpeningMs: number | null = null;
    let started = 0;
    for (const event of events) {
        if (!isApiJsonObject(event) || !marker || firstCleanupAtEpochMs === null) {
            throw new Error('Missing formation window evidence');
        }
        const { kind, ordinal, atEpochMs } = event;
        if (
            !isNonnegativeInteger(ordinal) || !isNonnegativeInteger(atEpochMs) || atEpochMs < marker.armedAtEpochMs ||
            event.delayMs !== delayMs || typeof event.aborted !== 'boolean'
        ) {
            throw new Error('Invalid formation hold');
        }
        if (atEpochMs >= firstCleanupAtEpochMs) {
            continue;
        }
        if (kind === 'started') {
            if (ordinal !== started + 1) {
                throw new Error('Missing or duplicate formation start');
            }
            started++;
            firstStartAfterOpeningMs ??= atEpochMs - marker.openingAtEpochMs;
            active.set(ordinal, atEpochMs);
            peakHeld = Math.max(peakHeld, active.size);
            continue;
        }
        const start = active.get(ordinal);
        if (kind !== 'released' || start === undefined || atEpochMs - start < delayMs - 2) {
            throw new Error('Unmatched or short formation hold');
        }
        active.delete(ordinal);
        durations.push(atEpochMs - start);
        if (event.aborted) {
            aborted++;
        }
    }
    return {
        firstStartAfterOpeningMs,
        peakHeld,
        started,
        aborted,
        unfinished: active.size,
        verified: durations.length,
        heldMs: computeDurationSummary(durations)
    };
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
