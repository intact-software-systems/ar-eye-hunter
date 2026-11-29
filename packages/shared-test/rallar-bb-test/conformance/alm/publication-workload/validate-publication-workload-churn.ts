import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';

import { decodePositiveInteger } from '../../../runtime/decode-runtime-result-values.ts';

/** Who of a room leaves and returns while the publishers stream: stated outright, so a point without churn names none. */
export type PublicationWorkloadChurn = PublicationWorkloadNoChurn | PublicationWorkloadChurnCycles;

export interface PublicationWorkloadNoChurn {
    readonly kind: 'none';
}

/**
 * `churnersPerRoom` subscribers of each room, once the window opens, each `cycleCount` times: stay `presentMs`, leave
 * the room, stay away `absentMs`, then join it again and wait for the room's layout to accept them. A room's other
 * subscribers stay throughout.
 */
export interface PublicationWorkloadChurnCycles {
    readonly kind: 'cycles';
    readonly churnersPerRoom: number;
    readonly cycleCount: number;
    readonly presentMs: number;
    readonly absentMs: number;
}

/** The counts a churn is checked against, each only where the fields it comes from hold their own bounds. */
export interface PublicationWorkloadChurnBounds {
    /** One room's subscribers. */
    readonly subscriberCount: number | undefined;
    readonly windowMs: number | undefined;
}

type PublicationWorkloadChurnField = Exclude<keyof PublicationWorkloadChurnCycles, 'kind'>;

const PUBLICATION_WORKLOAD_CHURN_KINDS: readonly string[] = ['none', 'cycles'];

/**
 * Every issue of the churn: each field's own, then the rules against the room and the window. At least one subscriber
 * of a room stays, so the room keeps a witness of what churn costs the members who stay; and the last rejoin starts
 * inside the window, so every cycle meets frames on both sides of its absence.
 */
export function validatePublicationWorkloadChurn(
    churn: PublicationWorkloadChurn,
    bounds: PublicationWorkloadChurnBounds
): readonly RallarValidationIssue[] {
    if (!PUBLICATION_WORKLOAD_CHURN_KINDS.includes(churn.kind)) {
        return [toIssue(
            '$.churn',
            'invalid-churn',
            `Expected a churn of kind ${PUBLICATION_WORKLOAD_CHURN_KINDS.join(' or ')}.`
        )];
    }
    if (churn.kind === 'none') {
        return [];
    }
    const fieldIssues = [
        validateChurnersPerRoom(churn, bounds.subscriberCount),
        validateWholeField(churn, 'cycleCount', 'invalid-cycle-count', 'Expected an integer of at least 1.'),
        validateWholeField(churn, 'presentMs', 'invalid-present-ms', 'Expected a positive integer of milliseconds.'),
        validateWholeField(churn, 'absentMs', 'invalid-absent-ms', 'Expected a positive integer of milliseconds.')
    ].filter((issue) => issue !== undefined);
    return [...fieldIssues, ...validateChurnInsideWindow(churn, bounds.windowMs)];
}

function validateChurnersPerRoom(
    churn: PublicationWorkloadChurnCycles,
    subscriberCount: number | undefined
): RallarValidationIssue | undefined {
    const ownIssue = validateWholeField(
        churn,
        'churnersPerRoom',
        'invalid-churners-per-room',
        'Expected an integer of at least 1.'
    );
    if (ownIssue !== undefined || subscriberCount === undefined || churn.churnersPerRoom < subscriberCount) {
        return ownIssue;
    }
    return toIssue(
        '$.churn.churnersPerRoom',
        'churners-leave-no-stable-subscriber',
        `Expected at most ${subscriberCount - 1}, so that one of the room's ${subscriberCount} subscribers stays.`
    );
}

/** Checked only where the cycle's three fields hold their own bounds. */
function validateChurnInsideWindow(
    churn: PublicationWorkloadChurnCycles,
    windowMs: number | undefined
): readonly RallarValidationIssue[] {
    const fields = ['cycleCount', 'presentMs', 'absentMs'] as const;
    if (windowMs === undefined || fields.some((field) => decodePositiveInteger(churn[field]) === undefined)) {
        return [];
    }
    const cyclesMs = churn.cycleCount * (churn.presentMs + churn.absentMs);
    return cyclesMs < windowMs ? [] : [toIssue(
        '$.churn',
        'churn-outside-window',
        `Expected cycles that end inside the window of ${windowMs} ms, so the last rejoin starts in it; ` +
            `${churn.cycleCount} cycles of ${churn.presentMs + churn.absentMs} ms take ${cyclesMs}.`
    )];
}

function validateWholeField(
    churn: PublicationWorkloadChurnCycles,
    field: PublicationWorkloadChurnField,
    code: string,
    message: string
): RallarValidationIssue | undefined {
    return decodePositiveInteger(churn[field]) === undefined ? toIssue(`$.churn.${field}`, code, message) : undefined;
}

function toIssue(path: string, code: string, message: string): RallarValidationIssue {
    return { path, code, message };
}
