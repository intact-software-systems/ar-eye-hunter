import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';

import { decodePositiveInteger } from '../../../runtime/decode-runtime-result-values.ts';

import { toPublicationWorkloadIssue } from './to-publication-workload-issue.ts';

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

/** Every field is a positive whole number: a count, or milliseconds. */
const CHURN_FIELD_ISSUES: Readonly<
    Record<PublicationWorkloadChurnField, Pick<RallarValidationIssue, 'code' | 'message'>>
> = {
    churnersPerRoom: { code: 'invalid-churners-per-room', message: 'Expected an integer of at least 1.' },
    cycleCount: { code: 'invalid-cycle-count', message: 'Expected an integer of at least 1.' },
    presentMs: { code: 'invalid-present-ms', message: 'Expected a positive integer of milliseconds.' },
    absentMs: { code: 'invalid-absent-ms', message: 'Expected a positive integer of milliseconds.' }
};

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
        return [toPublicationWorkloadIssue(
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
        validateWholeField(churn, 'cycleCount'),
        validateWholeField(churn, 'presentMs'),
        validateWholeField(churn, 'absentMs')
    ].filter((issue) => issue !== undefined);
    return [...fieldIssues, ...validateChurnInsideWindow(churn, bounds.windowMs)];
}

function validateChurnersPerRoom(
    churn: PublicationWorkloadChurnCycles,
    subscriberCount: number | undefined
): RallarValidationIssue | undefined {
    const ownIssue = validateWholeField(churn, 'churnersPerRoom');
    if (ownIssue !== undefined || subscriberCount === undefined || churn.churnersPerRoom < subscriberCount) {
        return ownIssue;
    }
    return toPublicationWorkloadIssue(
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
    return cyclesMs < windowMs ? [] : [toPublicationWorkloadIssue(
        '$.churn',
        'churn-outside-window',
        `Expected cycles that end inside the window of ${windowMs} ms, so the last rejoin starts in it; ` +
            `${churn.cycleCount} cycles of ${churn.presentMs + churn.absentMs} ms take ${cyclesMs}.`
    )];
}

function validateWholeField(
    churn: PublicationWorkloadChurnCycles,
    field: PublicationWorkloadChurnField
): RallarValidationIssue | undefined {
    const { code, message } = CHURN_FIELD_ISSUES[field];
    return decodePositiveInteger(churn[field]) === undefined
        ? toPublicationWorkloadIssue(`$.churn.${field}`, code, message)
        : undefined;
}
