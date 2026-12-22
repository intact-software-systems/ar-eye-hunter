import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import type { SessionOwnershipSignalBatch } from './session-ownership-signal-batch.mts';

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
    readonly event: 'handover' | 'resume' | 'partition' | 'logout';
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
    readonly batches: readonly SessionOwnershipSignalBatch.Observation[];
    /** Whether every recovery ended with a settled batch whole on a successor that stayed open. */
    readonly recovered: boolean;
    readonly lateClose: SessionOwnershipLateCloseReading | null;
}

/**
 * Each way the observations depart from single ownership: the server closes every socket the session left within
 * the bound, one successor stays open, no signal arrives twice, no settled signal reaches a socket the session
 * left, a settled batch arrives whole, and a late close retires nothing. A handover batch is held to at-most-once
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

/** At most once: no socket takes a signal twice, and no signal arrives on two sockets of the session. */
function computeRepeatViolations(batch: SessionOwnershipSignalBatch.Observation): readonly string[] {
    const violations = batch.deliveries
        .filter((delivery) => delivery.signalFrames > delivery.distinctSignals)
        .map((delivery) =>
            `${batch.phase} batch: the socket on ${delivery.process} received ${delivery.signalFrames} frames for ` +
            `${delivery.distinctSignals} signals; expected no signal twice`
        );
    if (batch.signalsOnSeveralSockets > 0) {
        const counts = batch.deliveries.map((delivery) => `${delivery.process} ${delivery.distinctSignals}`).join(', ');
        violations.push(
            `${batch.phase} batch: ${batch.signalsOnSeveralSockets} of ${batch.signalsSent} signals arrived on more ` +
                `than one socket of the session (${counts}); expected each on at most one`
        );
    }
    return violations;
}

/**
 * A socket the session left takes no signal sent after the handover completed or its bound passed: every socket
 * but a successor that stayed open. A closed socket receives nothing, so this judges the ones the server left open.
 */
function computeRetiredDeliveryViolations(
    batch: SessionOwnershipSignalBatch.Observation,
    successors: readonly SessionOwnershipProofSocket.State[]
): readonly string[] {
    const current = successors.filter((socket) => socket.open).map((socket) => socket.process);
    return batch.deliveries
        .filter((delivery) => !current.includes(delivery.process) && delivery.signalFrames > 0)
        .map((delivery) =>
            `${batch.phase} batch: the socket on ${delivery.process} the session left received ` +
            `${delivery.signalFrames} frames for ${delivery.distinctSignals} of ${batch.signalsSent} signals; expected none`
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
