import { computeFormationPressure } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-formation-pressure.ts';
import { expect, it } from 'vitest';

const marker = { openingAtEpochMs: 100, armedAtEpochMs: 150 };
const started = { kind: 'started', ordinal: 1, atEpochMs: 30200, delayMs: 19000, aborted: false };
const released = { ...started, kind: 'released', atEpochMs: 49200 };
const window = { marker, delayMs: 19000, firstCleanupAtEpochMs: 50000 };
it('counts overlapping requests once and separates censored and aborted releases', () => {
    const events = [started, { ...started, ordinal: 2 }, { ...started, ordinal: 3 }, { ...started, ordinal: 4 }, released, {
        ...released,
        ordinal: 2,
        aborted: true
    }, { ...released, ordinal: 3, atEpochMs: 50000 }];
    expect(computeFormationPressure({ ...window, events })).toEqual({
        firstStartAfterOpeningMs: 30100,
        peakHeld: 4,
        started: 4,
        aborted: 1,
        unfinished: 2,
        verified: 2,
        heldMs: { measured: 2, median: 19000, p95: 19000, max: 19000 }
    });
});
it('does not credit missing markers, shortened holds, or events outside the active run', () => {
    expect(computeFormationPressure({ ...window, marker: null, events: [] }).verified).toBe(0);
    for (
        const events of [[released], [started, started], [started, { ...released, atEpochMs: 49197 }], [started, { ...released, delayMs: 18000 }], [{
            ...started,
            atEpochMs: 149
        }], [started, released, released]]
    ) {
        expect(() => computeFormationPressure({ ...window, events })).toThrow();
    }
    expect(() => computeFormationPressure({ ...window, marker: null, events: [started] })).toThrow();
    expect(() => computeFormationPressure({ ...window, marker: { ...marker, armedAtEpochMs: 99 }, events: [started] })).toThrow();
});
