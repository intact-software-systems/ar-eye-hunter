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

    /** A heartbeat renews a presence and says nothing new; everything else is history. */
    export type EventClass = 'heartbeat' | 'history';

    export interface Limits {
        readonly historyMs: number;
        readonly heartbeatMs: number;
    }

    /** The minute it names makes every process name the same command, so the inbox keeps one of them. */
    export interface Command {
        readonly table: Table;
        readonly observedAtEpochMs: number;
    }

    /** An event that occurred before its class's cutoff is past its kept time. */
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

const GROUP_EVENT_CLASSES: Readonly<Record<GroupEventType, StateEventRetention.EventClass>> = {
    'group-created': 'history',
    'group-updated': 'history',
    'group-activation-status-changed': 'history',
    'group-archived': 'history',
    'group-deleted': 'history',
    'member-invited': 'history',
    'member-admission-requested': 'history',
    'member-joined': 'history',
    'member-left': 'history',
    'member-removed': 'history',
    'member-banned': 'history',
    'member-unbanned': 'history',
    'member-role-changed': 'history',
    'ownership-transferred': 'history',
    'publication-grant-changed': 'history',
    'session-connected': 'history',
    'session-heartbeat': 'heartbeat',
    'session-draining': 'history',
    'session-disconnected': 'history'
};

const CLIENT_EVENT_CLASSES: Readonly<Record<ClientEventType, StateEventRetention.EventClass>> = {
    'principal-created': 'history',
    'principal-updated': 'history',
    'principal-disabled': 'history',
    'principal-deleted': 'history',
    'instance-registered': 'history',
    'instance-updated': 'history',
    'instance-revoked': 'history',
    'session-authenticated': 'history',
    'session-connected': 'history',
    'session-heartbeat': 'heartbeat',
    'session-disconnected': 'history',
    'session-expired': 'history'
};

const EVENT_CLASSES_BY_TABLE: Readonly<
    Record<StateEventRetention.Table, ReadonlyMap<string, StateEventRetention.EventClass>>
> = {
    client: new Map(Object.entries(CLIENT_EVENT_CLASSES)),
    group: new Map(Object.entries(GROUP_EVENT_CLASSES))
};

export function getStateEventTypes(
    table: StateEventRetention.Table,
    eventClass: StateEventRetention.EventClass
): readonly string[] {
    return [...EVENT_CLASSES_BY_TABLE[table]].filter(([, value]) => value === eventClass).map(([type]) => type);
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
    switch (EVENT_CLASSES_BY_TABLE[table].get(event.eventType)) {
        case 'heartbeat':
            return event.occurredAtEpochMs < cutoffs.heartbeatEpochMs;
        case 'history':
            return event.occurredAtEpochMs < cutoffs.historyEpochMs;
        case undefined:
            return false;
    }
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
        query.eventTypes.every((type) => type === 'session-heartbeat');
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
