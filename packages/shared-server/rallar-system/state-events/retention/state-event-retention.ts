import type { ClientEventType } from '@shared/api/client-types.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireRecord
} from '@shared/api/exact-object-decoding.ts';
import type { GroupEventType } from '@shared/api/group-types.ts';

import type { StateEventListQuery } from '../state-event-listing.ts';

export namespace StateEventRetention {
    export type Table = 'client' | 'group';

    /** A `session-heartbeat` renews a presence and says nothing new; every other event is history. */
    export interface Limits {
        readonly historyMs: number;
        readonly heartbeatMs: number;
    }

    /** The minute it names makes every process name the same command, so the inbox keeps one of them. */
    export interface Command {
        readonly table: Table;
        readonly observedAtEpochMs: number;
    }

    /** An event that occurred before its cutoff is past its kept time. */
    export interface Cutoffs {
        readonly historyEpochMs: number;
        readonly heartbeatEpochMs: number;
    }

    export interface StoredEvent {
        readonly applicationId: string;
        readonly workspaceKey: string;
        /** The room or the player the event belongs to. */
        readonly ownerId: string;
        readonly eventId: string;
        readonly eventType: string;
        readonly occurredAtEpochMs: number;
    }
}

/** The receipt of a command names its event, so an event outlives the longest receipt by at least this. */
export const STATE_EVENT_RETENTION_MARGIN_MS = 24 * 60 * 60 * 1_000;

export const STATE_EVENT_HEARTBEAT_TYPE = 'session-heartbeat';

/** A record, not a list, so that a new event type does not compile until it is named here. */
const GROUP_HISTORY_EVENT_TYPES: Readonly<Record<Exclude<GroupEventType, typeof STATE_EVENT_HEARTBEAT_TYPE>, true>> = {
    'group-created': true,
    'group-updated': true,
    'group-activation-status-changed': true,
    'group-archived': true,
    'group-deleted': true,
    'member-invited': true,
    'member-admission-requested': true,
    'member-joined': true,
    'member-left': true,
    'member-removed': true,
    'member-banned': true,
    'member-unbanned': true,
    'member-role-changed': true,
    'ownership-transferred': true,
    'publication-grant-changed': true,
    'session-connected': true,
    'session-draining': true,
    'session-disconnected': true
};

const CLIENT_HISTORY_EVENT_TYPES: Readonly<Record<Exclude<ClientEventType, typeof STATE_EVENT_HEARTBEAT_TYPE>, true>> =
    {
        'principal-created': true,
        'principal-updated': true,
        'principal-disabled': true,
        'principal-deleted': true,
        'instance-registered': true,
        'instance-updated': true,
        'instance-revoked': true,
        'session-authenticated': true,
        'session-connected': true,
        'session-disconnected': true,
        'session-expired': true
    };

const HISTORY_EVENT_TYPES_BY_TABLE: Readonly<Record<StateEventRetention.Table, ReadonlySet<string>>> = {
    client: new Set(Object.keys(CLIENT_HISTORY_EVENT_TYPES)),
    group: new Set(Object.keys(GROUP_HISTORY_EVENT_TYPES))
};

export function getHistoryEventTypes(table: StateEventRetention.Table): readonly string[] {
    return [...HISTORY_EVENT_TYPES_BY_TABLE[table]];
}

export function computeStateEventCutoffs(
    limits: StateEventRetention.Limits,
    atEpochMs: number
): StateEventRetention.Cutoffs {
    return {
        historyEpochMs: Math.max(0, atEpochMs - limits.historyMs),
        heartbeatEpochMs: Math.max(0, atEpochMs - limits.heartbeatMs)
    };
}

export function isStateEventPastKeptTime(
    table: StateEventRetention.Table,
    event: Pick<StateEventRetention.StoredEvent, 'eventType' | 'occurredAtEpochMs'>,
    cutoffs: StateEventRetention.Cutoffs
): boolean {
    if (event.eventType === STATE_EVENT_HEARTBEAT_TYPE) {
        return event.occurredAtEpochMs < cutoffs.heartbeatEpochMs;
    }
    return HISTORY_EVENT_TYPES_BY_TABLE[table].has(event.eventType) &&
        event.occurredAtEpochMs < cutoffs.historyEpochMs;
}

/** A page that asks for heartbeats alone is judged by their shorter kept time, every other page by history's. */
export function isStateEventCursorExpired(
    query: StateEventListQuery,
    cutoffs: StateEventRetention.Cutoffs
): boolean {
    if (query.after === undefined) {
        return false;
    }
    const asksHeartbeatsOnly = query.eventTypes !== undefined && query.eventTypes.length > 0 &&
        query.eventTypes.every((type) => type === STATE_EVENT_HEARTBEAT_TYPE);
    return query.after.occurredAtEpochMs < (asksHeartbeatsOnly ? cutoffs.heartbeatEpochMs : cutoffs.historyEpochMs);
}

export function toStateEventRetentionResourceId(command: StateEventRetention.Command): string {
    return `state-event-retention:${command.table}:${command.observedAtEpochMs}`;
}

export function decodeStateEventRetentionCommand(value: unknown): StateEventRetention.Command {
    const command = requireRecord(value, 'State event retention command');
    requireExactKeys(command, ['table', 'observedAtEpochMs'], 'State event retention command');
    requireEpoch(command.observedAtEpochMs, 'State event retention observation time');
    if (command.table !== 'client' && command.table !== 'group') {
        throw new TypeError('State event retention table must be client or group');
    }
    return { table: command.table, observedAtEpochMs: Number(command.observedAtEpochMs) };
}
