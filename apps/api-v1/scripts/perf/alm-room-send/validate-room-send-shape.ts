import type { ALChannelPurpose } from '@shared/al-contracts/resolve-al-channel-send-defaults.ts';

import { ROOM_SEND_CELL_CONSTANTS } from './room-send-cell-constants.ts';
import { ROOM_SEND_ORDERINGS, type RoomSendOrdering } from './room-send-ordering.ts';

/**
 * What a publisher does beyond offering each send once at its due instant. `none`: nothing, so the run shows the
 * server alone: a send it has not answered for is never offered again, and a track it stalls stays stalled.
 * `client-stand-in`: it answers the server's gap NACKs and repair requests and re-offers a send its server has not
 * answered for, as `RoomSendClientStandIn` states.
 */
export type RoomSendSenderRecovery = 'none' | 'client-stand-in';

/**
 * The typed-channel purpose whose send defaults every send of a run takes. The two receipted purposes differ only in
 * their ACK mode, `all-logical-recipients` against `receiver`, which a room send normalizes to one ACK algorithm.
 */
export type RoomSendPurpose = Extract<ALChannelPurpose, 'notification' | 'command'>;

/**
 * What one run of the cell varies: whether its sends name an ordering key, the purpose they are sent under, how many
 * sessions the room holds and how many of them publish, how fast, for how long, at what database latency, what a
 * publisher does to recover a send, how many recipients never ACK, and how many connections each instance's
 * application pool may open.
 */
export interface RoomSendShape {
    /** Whether the sends of the run name the room's ordering key, every one alike. */
    readonly ordering: RoomSendOrdering;
    readonly purpose: RoomSendPurpose;
    /** The sessions of the one room, from 2 to `ROOM_SEND_CELL_CONSTANTS.maxSessionCount`. */
    readonly sessions: number;
    /** The sessions that publish. Under `ordering-key` each offers a track of its own. */
    readonly publishers: number;
    /** The sends each publisher offers every second, open-loop. */
    readonly sendsPerSecond: number;
    /** The length of the send window, in seconds. */
    readonly durationS: number;
    /**
     * What each of the delayed round trips to the database costs on top of its own time, in milliseconds
     * (`ROOM_SEND_DELAYED_ROUND_TRIPS`); the others cost nothing more.
     */
    readonly delayMs: number;
    readonly senderRecovery: RoomSendSenderRecovery;
    /**
     * The last sessions of the room that read every copy written to them and never ACK one, so every send's receipt
     * stays open and the WS server's live resend writes it to them again. None of them publishes.
     */
    readonly silentRecipients: number;
    /** The most connections each instance's application pool opens: its statements and transactions share them. */
    readonly applicationPoolMaxConnections: number;
}

/**
 * A shape without its ordering: the fields the reference run gives a value, where the ordering is the invocation's
 * to state.
 */
export type RoomSendShapeWithoutOrdering = Omit<RoomSendShape, 'ordering'>;

/**
 * An issue of a number repeats the number; an issue of the ordering or of the sender recovery never repeats the text
 * it was given.
 */
export interface RoomSendShapeIssue {
    readonly code:
        | 'invalid-ordering'
        | 'invalid-purpose'
        | 'invalid-sessions'
        | 'invalid-publishers'
        | 'invalid-sends-per-second'
        | 'invalid-duration-s'
        | 'invalid-delay-ms'
        | 'invalid-sender-recovery'
        | 'invalid-silent-recipients'
        | 'invalid-application-pool';
    readonly message: string;
}

export const ROOM_SEND_SENDER_RECOVERIES: readonly RoomSendSenderRecovery[] = ['none', 'client-stand-in'];

export const ROOM_SEND_PURPOSES: readonly RoomSendPurpose[] = ['notification', 'command'];

/** A room holds at least a publisher and one recipient. */
const MIN_SESSION_COUNT = 2;

/**
 * Every issue of a shape, in the order of its fields; none means the cell can run it. The ordering and the sender
 * recovery are each one of the two the cell knows, which a shape decoded from JSON or from a command line may fail to
 * be.
 */
export function validateRoomSendShape(shape: RoomSendShape): readonly RoomSendShapeIssue[] {
    const orderingIssues: readonly RoomSendShapeIssue[] = ROOM_SEND_ORDERINGS.includes(shape.ordering)
        ? []
        : [{ code: 'invalid-ordering', message: 'ordering must be ordering-key or unordered' }];
    return [...orderingIssues, ...validateRoomSendShapeWithoutOrdering(shape)];
}

/**
 * Every issue of a shape without its ordering. Each number is whole, so every publisher offers a whole number of
 * sends, the rate times the duration, and nothing is rounded. An application pool opens at least one connection. A
 * command line that names no ordering has no shape, and is told every issue of these fields all the same.
 */
export function validateRoomSendShapeWithoutOrdering(
    shape: RoomSendShapeWithoutOrdering
): readonly RoomSendShapeIssue[] {
    const issues: RoomSendShapeIssue[] = [];
    if (!ROOM_SEND_PURPOSES.includes(shape.purpose)) {
        issues.push({ code: 'invalid-purpose', message: 'purpose must be notification or command' });
    }
    issues.push(...validateRoomSendSessions(shape.sessions), ...validateRoomSendPublishers(shape));
    if (!isWholeNumberOfAtLeast(shape.sendsPerSecond, 1)) {
        issues.push({
            code: 'invalid-sends-per-second',
            message: `sendsPerSecond must be a whole number of at least 1; received ${shape.sendsPerSecond}`
        });
    }
    if (!isWholeNumberOfAtLeast(shape.durationS, 1)) {
        issues.push({
            code: 'invalid-duration-s',
            message: `durationS must be a whole number of at least 1; received ${shape.durationS}`
        });
    }
    if (!isWholeNumberOfAtLeast(shape.delayMs, 0)) {
        issues.push({
            code: 'invalid-delay-ms',
            message: `delayMs must be a whole number of at least 0; received ${shape.delayMs}`
        });
    }
    if (!ROOM_SEND_SENDER_RECOVERIES.includes(shape.senderRecovery)) {
        issues.push({ code: 'invalid-sender-recovery', message: 'senderRecovery must be none or client-stand-in' });
    }
    issues.push(...validateRoomSendSilentRecipients(shape));
    if (!isWholeNumberOfAtLeast(shape.applicationPoolMaxConnections, 1)) {
        issues.push({
            code: 'invalid-application-pool',
            message: 'applicationPoolMaxConnections must be a whole number of at least 1; ' +
                `received ${shape.applicationPoolMaxConnections}`
        });
    }
    return issues;
}

function validateRoomSendSessions(sessions: number): readonly RoomSendShapeIssue[] {
    const { maxSessionCount } = ROOM_SEND_CELL_CONSTANTS;
    return isWholeNumberOfAtLeast(sessions, MIN_SESSION_COUNT) && sessions <= maxSessionCount ? [] : [{
        code: 'invalid-sessions',
        message: `sessions must be a whole number from ${MIN_SESSION_COUNT} to ${maxSessionCount}; received ${sessions}`
    }];
}

/**
 * All the sessions of the room may publish: a send still has every other session as its audience. Of a shape whose
 * sessions are invalid, the largest room bounds them.
 */
function validateRoomSendPublishers(shape: RoomSendShapeWithoutOrdering): readonly RoomSendShapeIssue[] {
    const sessions = resolveRoomSendSessionBound(shape);
    return isWholeNumberOfAtLeast(shape.publishers, 1) && shape.publishers <= sessions ? [] : [{
        code: 'invalid-publishers',
        message: `publishers must be a whole number from 1 to ${sessions}, the sessions of the room; ` +
            `received ${shape.publishers}`
    }];
}

/**
 * A silent recipient is never a publisher, so at most the sessions that do not publish are silent. Of a shape whose
 * publishers are invalid, every session but one publisher's.
 */
function validateRoomSendSilentRecipients(shape: RoomSendShapeWithoutOrdering): readonly RoomSendShapeIssue[] {
    const publishers = validateRoomSendPublishers(shape).length === 0 ? shape.publishers : 1;
    const largest = resolveRoomSendSessionBound(shape) - publishers;
    return isWholeNumberOfAtLeast(shape.silentRecipients, 0) && shape.silentRecipients <= largest ? [] : [{
        code: 'invalid-silent-recipients',
        message: `silentRecipients must be a whole number from 0 to ${largest}, the sessions that do not publish; ` +
            `received ${shape.silentRecipients}`
    }];
}

function resolveRoomSendSessionBound(shape: RoomSendShapeWithoutOrdering): number {
    return validateRoomSendSessions(shape.sessions).length === 0
        ? shape.sessions
        : ROOM_SEND_CELL_CONSTANTS.maxSessionCount;
}

function isWholeNumberOfAtLeast(value: number, minimum: number): boolean {
    return Number.isSafeInteger(value) && value >= minimum;
}
