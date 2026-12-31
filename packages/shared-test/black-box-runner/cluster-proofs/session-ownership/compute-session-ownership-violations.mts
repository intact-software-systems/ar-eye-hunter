import type { SessionOwnershipMessageBatch } from './session-ownership-message-batch.mts';
import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';

/**
 * The connection generation the recipient's client snapshot names as active for the session: while only the
 * earlier socket is open, once the snapshot named the later socket, and after the late close (`null` when the
 * snapshot then names none).
 */
export interface SessionOwnershipLateCloseReading {
    readonly activeGenerationOnPredecessor: string;
    readonly activeGenerationBeforeClose: string;
    readonly activeGenerationAfterClose: string | null;
}

/** The event that retires a socket, when it happened on the proof's clock, and how long the server has from it. */
export interface SessionOwnershipRetirementDeadline {
    readonly event: 'handover' | 'resume' | 'partition';
    readonly sinceEpochMs: number;
    readonly boundMs: number;
}

export interface SessionOwnershipObservations {
    /** When the session's later connect, or the last of its simultaneous ones, had settled. */
    readonly handoverAtEpochMs: number;
    /** How long after the handover the server has to close a socket the session left. */
    readonly boundMs: number;
    /** The sockets the server owes a close within the bound: none where the proof or a fault closes the earlier one. */
    readonly retired: readonly SessionOwnershipProofSocket.State[];
    /** The sockets of the later connects, as they stood when the bound had passed. */
    readonly successors: readonly SessionOwnershipProofSocket.State[];
    readonly batches: readonly SessionOwnershipMessageBatch.Observation[];
    /** Whether every recovery ended with a settled batch whole on a successor that stayed open. */
    readonly recovered: boolean;
    readonly lateClose: SessionOwnershipLateCloseReading | null;
}

/**
 * Each way the observations depart from single ownership: the server closes every socket the session left within
 * the bound, one successor stays open, no message arrives twice, no settled message reaches a socket the session
 * left, no message sent without a link reaches any, a settled batch arrives whole, and a late close retires nothing. A handover batch is held to at-most-once
 * only: its route is uncertain and a correct server may drop it.
 */
export function computeSessionOwnershipViolations(observed: SessionOwnershipObservations): readonly string[] {
    const settled = observed.batches.filter((batch) => batch.phase === 'settled');
    const deadline = toHandoverDeadline(observed);
    return [
        ...observed.retired.flatMap((socket) => computeRetirementViolations(socket, deadline)),
        ...computeSingleOwnerViolations(observed),
        ...observed.batches.flatMap(computeRepeatViolations),
        ...settled.flatMap((batch) => computeRetiredDeliveryViolations(batch, observed.successors)),
        ...observed.batches.filter((batch) => batch.phase === 'unlinked').flatMap(computeUnlinkedDeliveryViolations),
        ...(observed.recovered
            ? []
            : [`of ${settled.length} settled batches, a recovery ended with none whole on a socket that stayed open`]),
        ...(observed.lateClose === null ? [] : computeLateCloseViolations(observed.lateClose))
    ];
}

/** The server closes the socket, or refused it, no later than the bound after the event that retires it. */
export function computeRetirementViolations(
    socket: SessionOwnershipProofSocket.State,
    { event, sinceEpochMs, boundMs }: SessionOwnershipRetirementDeadline
): readonly string[] {
    const serverClose = socket.closes.find((close) => close.closedBy === 'server');
    if (!socket.opened || (serverClose !== undefined && serverClose.closedAtEpochMs <= sinceEpochMs + boundMs)) {
        return [];
    }
    const standing = serverClose === undefined
        ? (socket.open ? 'still open' : 'closed by the proof')
        : `closed after ${serverClose.closedAtEpochMs - sinceEpochMs} ms`;
    return [
        `the socket on ${socket.process} was not closed by the server within ${boundMs} ms of the ${event} (${standing})`
    ];
}

/** Of the later connects one stays open, and the server retired every other within the bound. */
function computeSingleOwnerViolations(observed: SessionOwnershipObservations): readonly string[] {
    const { successors, boundMs } = observed;
    const open = successors.filter((socket) => socket.open);
    if (open.length !== 1) {
        const standings = successors.map((socket) => `${socket.process} ${socket.open ? 'open' : 'closed'}`).join(', ');
        return [
            `${open.length} of ${successors.length} sockets of the later connects are open after ${boundMs} ms; ` +
            `expected exactly one (${standings})`
        ];
    }
    return successors
        .filter((socket) => !socket.open)
        .flatMap((socket) => computeRetirementViolations(socket, toHandoverDeadline(observed)));
}

/** At most once: no socket takes a message twice, and no message arrives on two sockets of the session. */
function computeRepeatViolations(batch: SessionOwnershipMessageBatch.Observation): readonly string[] {
    const violations = batch.deliveries
        .filter((delivery) => delivery.messageFrames > delivery.distinctMessages)
        .map((delivery) =>
            `${batch.phase} batch: the socket on ${delivery.process} received ${delivery.messageFrames} frames for ` +
            `${delivery.distinctMessages} messages; expected no message twice`
        );
    if (batch.messagesOnSeveralSockets > 0) {
        const counts = batch.deliveries.map((delivery) => `${delivery.process} ${delivery.distinctMessages}`).join(
            ', '
        );
        violations.push(
            `${batch.phase} batch: ${batch.messagesOnSeveralSockets} of ${batch.messagesSent} messages arrived on more ` +
                `than one socket of the session (${counts}); expected each on at most one`
        );
    }
    return violations;
}

/**
 * A socket the session left takes no message sent after the handover completed or its bound passed: every socket
 * but a successor that stayed open. A closed socket receives nothing, so this judges the ones the server left open.
 */
function computeRetiredDeliveryViolations(
    batch: SessionOwnershipMessageBatch.Observation,
    successors: readonly SessionOwnershipProofSocket.State[]
): readonly string[] {
    const current = successors.filter((socket) => socket.open).map((socket) => socket.process);
    return batch.deliveries
        .filter((delivery) => !current.includes(delivery.process) && delivery.messageFrames > 0)
        .map((delivery) =>
            `${batch.phase} batch: the socket on ${delivery.process} the session left received ` +
            `${delivery.messageFrames} frames for ${delivery.distinctMessages} of ${batch.messagesSent} messages; expected none`
        );
}

/** What had no link to go over is lost: no socket takes it, also not once the link is up again (D1259). */
function computeUnlinkedDeliveryViolations(batch: SessionOwnershipMessageBatch.Observation): readonly string[] {
    return batch.deliveries
        .filter((delivery) => delivery.messageFrames > 0)
        .map((delivery) =>
            `${batch.phase} batch: the socket on ${delivery.process} received ${delivery.messageFrames} frames for ` +
            `${delivery.distinctMessages} of ${batch.messagesSent} messages; expected none`
        );
}

/** A late close of an earlier socket retires nothing: the session stays active under the later socket's generation. */
function computeLateCloseViolations(reading: SessionOwnershipLateCloseReading): readonly string[] {
    return reading.activeGenerationAfterClose === reading.activeGenerationBeforeClose
        ? []
        : [
            `the late close changed the session's active connection generation from ` +
            `${reading.activeGenerationBeforeClose} to ${reading.activeGenerationAfterClose ?? 'none'}`
        ];
}

function toHandoverDeadline(observed: SessionOwnershipObservations): SessionOwnershipRetirementDeadline {
    return { event: 'handover', sinceEpochMs: observed.handoverAtEpochMs, boundMs: observed.boundMs };
}
