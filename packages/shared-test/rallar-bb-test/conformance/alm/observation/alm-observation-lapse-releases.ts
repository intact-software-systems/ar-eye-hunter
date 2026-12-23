import type { RallarBlackBoxTestRecord } from '../../../rallar-black-box-test-contracts.ts';

/** What one outbound `effect-drain` of an agent's page stated as its `lapseReleasedCount`. */
export interface ALMObservationLapseReleaseReading {
    readonly atEpochMs: number;
    readonly agentId: string;
    readonly releasedCount: number;
}

/**
 * The finished claims the family's outbound renewals released where they would have lapsed (D1138), over every
 * outbound drain the run retained. Zero is not proof that the release never ran: a release the store rejected or had
 * not answered is not counted, a drain still running at the end states none, and an inbound drain never does. A row
 * another owner took over before the write is counted, since the store refuses that release without saying so.
 * `unmeasured` is a run with no such drain.
 */
export type ALMObservationLapseReleases =
    | Readonly<{
        outcome: 'measured';
        releasedCount: number;
        drainCount: number;
        /** The drains that stated a release, in the order they ended, with when, from the run's first event. */
        releasingDrains: readonly ALMObservationReleasingDrain[];
    }>
    | Readonly<{ outcome: 'unmeasured'; }>;

export interface ALMObservationReleasingDrain {
    readonly agentId: string;
    readonly endedAfterMs: number;
    readonly releasedCount: number;
}

/** A drain recorded before the count existed states none and is skipped, as is every other diagnostic. */
export function decodeALMObservationLapseRelease(
    diagnostic: Readonly<{ atEpochMs: number; agentId: string; detail: RallarBlackBoxTestRecord; }>
): ALMObservationLapseReleaseReading | undefined {
    const releasedCount = diagnostic.detail.lapseReleasedCount;
    return typeof releasedCount === 'number' && Number.isFinite(releasedCount)
        ? { atEpochMs: diagnostic.atEpochMs, agentId: diagnostic.agentId, releasedCount }
        : undefined;
}

export function computeALMObservationLapseReleases(
    readings: readonly ALMObservationLapseReleaseReading[],
    firstEventAtEpochMs: number
): ALMObservationLapseReleases {
    if (readings.length === 0) {
        return { outcome: 'unmeasured' };
    }
    return {
        outcome: 'measured',
        releasedCount: readings.reduce((total, reading) => total + reading.releasedCount, 0),
        drainCount: readings.length,
        releasingDrains: readings.filter((reading) => reading.releasedCount > 0)
            .toSorted((left, right) => left.atEpochMs - right.atEpochMs)
            .map(({ agentId, atEpochMs, releasedCount }) => ({
                agentId,
                endedAfterMs: atEpochMs - firstEventAtEpochMs,
                releasedCount
            }))
    };
}

export function toALMObservationLapseReleasesSummary(lapseReleases: ALMObservationLapseReleases): string {
    if (lapseReleases.outcome === 'unmeasured') {
        return 'lapseReleases=unmeasured';
    }
    const { releasedCount, drainCount, releasingDrains } = lapseReleases;
    const drains = releasingDrains.map((drain) => `${drain.agentId} +${(drain.endedAfterMs / 1_000).toFixed(1)}s`);
    return `lapseReleases=${releasedCount} over ${drainCount} drains${
        drains.length === 0 ? '' : ` (${drains.join(', ')})`
    }`;
}
