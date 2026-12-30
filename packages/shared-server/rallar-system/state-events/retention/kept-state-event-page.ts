import type { StateEventListQuery } from '../state-event-listing.ts';
import { STATE_EVENT_HEARTBEAT_TYPE, type StateEventRetention } from './state-event-retention.ts';

/** A page that asks for heartbeats alone is judged by their kept time, every other page by history's. */
export function isStateEventCursorExpired(
    query: StateEventListQuery,
    cutoffs: StateEventRetention.Cutoffs
): boolean {
    return query.after !== undefined && query.after.occurredAtEpochMs < toCursorCutoffEpochMs(query, cutoffs);
}

/** Expired rows wait for their removal, so a page leaves them out: its cursor must not be one the next page refuses. */
export function toKeptStateEventPageQuery(
    query: StateEventListQuery,
    cutoffs: StateEventRetention.Cutoffs
): StateEventListQuery {
    return {
        ...query,
        keptFrom: {
            historyEpochMs: cutoffs.historyEpochMs,
            heartbeatEpochMs: Math.max(cutoffs.heartbeatEpochMs, toCursorCutoffEpochMs(query, cutoffs))
        }
    };
}

function toCursorCutoffEpochMs(query: StateEventListQuery, cutoffs: StateEventRetention.Cutoffs): number {
    const asksHeartbeatsOnly = query.eventTypes !== undefined && query.eventTypes.length > 0 &&
        query.eventTypes.every((type) => type === STATE_EVENT_HEARTBEAT_TYPE);
    return asksHeartbeatsOnly ? cutoffs.heartbeatEpochMs : cutoffs.historyEpochMs;
}
