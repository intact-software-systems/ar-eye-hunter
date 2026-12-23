import type { PublicationWorkloadClockReadings } from '../clock/decode-publication-workload-clock-readings.ts';
import type { PublicationWorkloadRoomFigures } from '../to-publication-workload-figures.ts';

/** One agent's readings of its clock against the API's; `null` for a point on its agents' own clocks. */
export interface PublicationWorkloadAgentClock {
    readonly agentId: string;
    readonly readings: PublicationWorkloadClockReadings | null;
    /** `null` where the agent has no second reading. */
    readonly drift: PublicationWorkloadClockDrift | null;
}

/** How far the offset moved over the window, beside what the two readings together leave uncertain. */
export interface PublicationWorkloadClockDrift {
    readonly driftMs: number;
    readonly uncertaintyMs: number;
    /** False says the clock itself moved: it drifted or stepped, and the ages hold that. */
    readonly withinUncertainty: boolean;
}

/** Whether one subscriber's age percentiles can be read, on a point on the API's clock. */
export interface PublicationWorkloadAgeUse {
    readonly subscriberAgentId: string;
    /** False once an age stands as 0 in place of a reading below it: the percentiles then count zeros no one measured. */
    readonly percentilesUsable: boolean;
    readonly zeroedSamples: number;
    readonly lowestAgeMs: number | null;
    /** The subscriber's uncertainty and the greatest of its room's publishers', before the window. */
    readonly uncertaintyMs: number;
    /** False says the lowest age is below what the readings leave uncertain: a clock moved after its reading. */
    readonly lowestAgeWithinUncertainty: boolean;
}

/** Every publisher, then every subscriber, a churner's too. */
export function computePublicationWorkloadAgentClocks(
    room: PublicationWorkloadRoomFigures
): readonly PublicationWorkloadAgentClock[] {
    return [...room.publishers, ...room.subscribers, ...room.churners].map(({ agentId, clock }) => ({
        agentId,
        readings: clock,
        drift: clock === null || clock.after === null
            ? null
            : toDrift(
                clock.after.offsetMs - clock.before.offsetMs,
                clock.before.uncertaintyMs + clock.after.uncertaintyMs
            )
    }));
}

/** None for a point on its agents' own clocks, where no age is put on another clock. */
export function computePublicationWorkloadAgeUses(
    room: PublicationWorkloadRoomFigures
): readonly PublicationWorkloadAgeUse[] {
    const publisherUncertaintyMs = Math.max(0, ...room.publishers.map(({ clock }) => clock?.before.uncertaintyMs ?? 0));
    return room.subscribers.flatMap(({ agentId, clock, sampleAgeClock }) => {
        if (clock === null || sampleAgeClock === null) {
            return [];
        }
        const uncertaintyMs = clock.before.uncertaintyMs + publisherUncertaintyMs;
        const { zeroedSamples, lowestAgeMs } = sampleAgeClock;
        return [{
            subscriberAgentId: agentId,
            percentilesUsable: zeroedSamples === 0,
            zeroedSamples,
            lowestAgeMs,
            uncertaintyMs,
            lowestAgeWithinUncertainty: lowestAgeMs === null || lowestAgeMs >= -uncertaintyMs
        }];
    });
}

function toDrift(driftMs: number, uncertaintyMs: number): PublicationWorkloadClockDrift {
    return { driftMs, uncertaintyMs, withinUncertainty: Math.abs(driftMs) <= uncertaintyMs };
}
