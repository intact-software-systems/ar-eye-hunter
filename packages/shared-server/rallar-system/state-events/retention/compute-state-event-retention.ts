import { validateComputedProjection, type ComputedDataValidationIssue } from '../../computed-data-validation.ts';
import { isStateEventPastKeptTime, type StateEventRetention } from './state-event-retention.ts';

export const STATE_EVENT_RETENTION_PAGE_SIZE = 1_000;

export interface StateEventRetentionRead {
    readonly command: StateEventRetention.Command;
    readonly cutoffs: StateEventRetention.Cutoffs;
    readonly events: readonly StateEventRetention.StoredEvent[];
}

/** The key columns of the page, one array each, as the delete statement binds them. */
export interface StateEventDeletion {
    readonly table: StateEventRetention.Table;
    readonly applicationIds: readonly string[];
    readonly workspaceKeys: readonly string[];
    readonly ownerIds: readonly string[];
    readonly eventIds: readonly string[];
    readonly occurredAtEpochMs: readonly string[];
}

export interface StateEventRetentionResult {
    readonly table: StateEventRetention.Table;
    readonly observedAtEpochMs: number;
    /** The rows this command chose; one that was already gone counts too. */
    readonly expiredEventCount: number;
}

export interface StateEventRetentionComputed {
    readonly deletion: StateEventDeletion | null;
    readonly result: StateEventRetentionResult;
}

export function computeStateEventRetention(read: StateEventRetentionRead): StateEventRetentionComputed {
    const { command, events } = read;
    return {
        deletion: events.length === 0 ? null : {
            table: command.table,
            applicationIds: events.map((event) => event.applicationId),
            workspaceKeys: events.map((event) => event.workspaceKey),
            ownerIds: events.map((event) => event.ownerId),
            eventIds: events.map((event) => event.eventId),
            occurredAtEpochMs: events.map((event) => String(event.occurredAtEpochMs))
        },
        result: { ...command, expiredEventCount: events.length }
    };
}

export function validateStateEventRetention(
    read: StateEventRetentionRead,
    computed: StateEventRetentionComputed
): readonly ComputedDataValidationIssue[] {
    const { command, cutoffs, events } = read;
    const keptEvents = events.filter((event) => !isStateEventPastKeptTime(command.table, event, cutoffs));
    return [
        ...(events.length > STATE_EVENT_RETENTION_PAGE_SIZE
            ? [toIssue('events', `A page holds at most ${STATE_EVENT_RETENTION_PAGE_SIZE} events`)]
            : []),
        ...keptEvents.map((event) => toIssue(`events.${event.eventId}`, 'The event is still inside its kept time')),
        ...validateComputedProjection(computeStateEventRetention(read), computed, 'state-event-retention')
    ];
}

function toIssue(path: string, message: string): ComputedDataValidationIssue {
    return { path, message, cause: new TypeError(`${path}: ${message}`) };
}
