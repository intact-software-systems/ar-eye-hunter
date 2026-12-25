import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import {
    decodePublicationWorkloadLayoutEvents,
    type PublicationWorkloadLayoutEvent
} from './decode-publication-workload-layout-events.ts';

/** One layout of a room as its agents' pages logged it, on the clock the point's stamps are read on. */
export interface PublicationWorkloadLayoutChange {
    readonly version: number;
    /** When the pages were told of it. */
    readonly planned: PublicationWorkloadLayoutPhase;
    /** When they routed by it. */
    readonly accepted: PublicationWorkloadLayoutPhase;
}

/** The first and the last page to log it; both `null` where none did. */
export interface PublicationWorkloadLayoutPhase {
    readonly agentCount: number;
    readonly firstEpochMs: number | null;
    readonly lastEpochMs: number | null;
}

/** A layout as one frame saw it: when the room's first page logged it, less the frame's send. */
export interface PublicationWorkloadNearLayoutChange {
    readonly version: number;
    readonly firstSeenAfterSendMs: number;
}

/**
 * The layouts of a room, in version order. `offsetsMs` puts each agent's own clock on the point's. A page logs that a
 * layout was planned and accepted, never why: what made the server plan it stands only in the server's log.
 */
export function computePublicationWorkloadLayoutChanges(
    eventRows: readonly ApiJsonValue[],
    offsetsMs: ReadonlyMap<string, number>
): readonly PublicationWorkloadLayoutChange[] {
    const events = decodePublicationWorkloadLayoutEvents(eventRows, offsetsMs);
    const layouts = new Map(events.map(({ layoutKey, version }) => [layoutKey, version]));
    return [...layouts].toSorted(([, left], [, right]) => left - right).map(([layoutKey, version]) => {
        const ofLayout = events.filter((event) => event.layoutKey === layoutKey);
        return {
            version,
            planned: toPhase(ofLayout.filter(({ kind }) => kind === 'layoutPlanned')),
            accepted: toPhase(ofLayout.filter(({ kind }) => kind === 'layoutAccepted'))
        };
    });
}

/** The last layout first seen at or before a send, and the first one seen after it; `null` where the room has none. */
export function resolvePublicationWorkloadNearLayoutChanges(
    changes: readonly PublicationWorkloadLayoutChange[],
    sentAtEpochMs: number
): Readonly<Record<'before' | 'after', PublicationWorkloadNearLayoutChange | null>> {
    const near = changes.flatMap(({ version, planned, accepted }) => {
        const firstSeenEpochMs = planned.firstEpochMs ?? accepted.firstEpochMs;
        return firstSeenEpochMs === null ? [] : [{ version, firstSeenAfterSendMs: firstSeenEpochMs - sentAtEpochMs }];
    }).toSorted((left, right) => left.firstSeenAfterSendMs - right.firstSeenAfterSendMs);
    return {
        before: near.findLast(({ firstSeenAfterSendMs }) => firstSeenAfterSendMs <= 0) ?? null,
        after: near.find(({ firstSeenAfterSendMs }) => firstSeenAfterSendMs > 0) ?? null
    };
}

function toPhase(events: readonly PublicationWorkloadLayoutEvent[]): PublicationWorkloadLayoutPhase {
    const times = events.map(({ atEpochMs }) => atEpochMs).toSorted((left, right) => left - right);
    return {
        agentCount: new Set(events.map(({ agentId }) => agentId)).size,
        firstEpochMs: times[0] ?? null,
        lastEpochMs: times.at(-1) ?? null
    };
}
