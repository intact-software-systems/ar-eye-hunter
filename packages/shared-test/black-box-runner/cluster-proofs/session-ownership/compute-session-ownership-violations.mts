import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import type { SessionOwnershipSignalBatch } from './session-ownership-signal-batch.mts';

/**
 * The connection generation the recipient's client snapshot names as active for the session, `null` when it names
 * none: while only the socket on A is open, once the socket on B opened, and after the late close of A.
 */
export interface SessionOwnershipLateCloseReading {
    readonly activeGenerationOnPredecessor: string | null;
    readonly activeGenerationBeforeClose: string | null;
    readonly activeGenerationAfterClose: string | null;
}

/** The handover's own property: the server closes the socket the session left, or refuses it, within the bound. */
export function computeRetirementViolations(
    socket: SessionOwnershipProofSocket.State,
    boundMs: number
): readonly string[] {
    if (isRetiredByServer(socket)) {
        return [];
    }
    const standing = socket.open ? 'still open' : 'closed by the proof';
    return [
        `the socket on ${socket.process} the session left was not closed by the server within ${boundMs} ms (${standing})`
    ];
}

/** Of the sockets that connected at the same time, one stays open and the server retired every other. */
export function computeSingleOwnerViolations(
    candidates: readonly SessionOwnershipProofSocket.State[],
    boundMs: number
): readonly string[] {
    const open = candidates.filter((socket) => socket.open);
    if (open.length !== 1) {
        const standings = candidates.map((socket) => `${socket.process} ${socket.open ? 'open' : 'closed'}`).join(', ');
        return [
            `${open.length} of ${candidates.length} simultaneous sockets are open after ${boundMs} ms; ` +
            `expected exactly one (${standings})`
        ];
    }
    return candidates.filter((socket) => !socket.open).flatMap((socket) =>
        computeRetirementViolations(socket, boundMs)
    );
}

/** At most once: no socket takes a signal twice, and no signal arrives on two sockets of the session. */
export function computeRepeatViolations(batch: SessionOwnershipSignalBatch.Observation): readonly string[] {
    const violations = batch.deliveries
        .filter((delivery) => delivery.signalFrames > delivery.distinctSignals)
        .map((delivery) =>
            `${batch.phase} batch: the socket on ${delivery.process} received ${delivery.signalFrames} frames for ` +
            `${delivery.distinctSignals} signals; expected no signal twice`
        );
    if (batch.signalsOnSeveralSockets > 0) {
        violations.push(
            `${batch.phase} batch: ${batch.signalsOnSeveralSockets} of ${batch.signalsSent} signals arrived on more ` +
                `than one socket of the session (${toDeliveryCounts(batch)}); expected each on at most one`
        );
    }
    return violations;
}

/** After the handover the session's current socket takes every signal exactly once and no other socket takes any. */
export function computeSettledDeliveryViolations(
    batch: SessionOwnershipSignalBatch.Observation,
    currentProcess: SessionOwnershipProofSocket.Process
): readonly string[] {
    const retired = batch.deliveries.filter((delivery) => delivery.process !== currentProcess);
    const violations = batch.deliveries
        .filter((delivery) =>
            delivery.process === currentProcess &&
            (delivery.signalFrames !== batch.signalsSent || delivery.distinctSignals !== batch.signalsSent)
        )
        .map((delivery) =>
            `${batch.phase} batch: the session's socket on ${delivery.process} received ${delivery.signalFrames} ` +
            `frames for ${delivery.distinctSignals} of ${batch.signalsSent} signals; expected each exactly once`
        );
    return [...violations, ...computeRetiredDeliveryViolations(batch, retired.map((delivery) => delivery.process))];
}

/** A socket the session left takes no signal sent after the handover completed or its bound passed. */
export function computeRetiredDeliveryViolations(
    batch: SessionOwnershipSignalBatch.Observation,
    retiredProcesses: readonly SessionOwnershipProofSocket.Process[]
): readonly string[] {
    return batch.deliveries
        .filter((delivery) => retiredProcesses.includes(delivery.process) && delivery.signalFrames > 0)
        .map((delivery) =>
            `${batch.phase} batch: the socket on ${delivery.process} the session left received ` +
            `${delivery.signalFrames} frames for ${delivery.distinctSignals} of ${batch.signalsSent} signals; expected none`
        );
}

/**
 * A late close of an earlier socket retires nothing. The reading before the close must already name the later
 * socket's generation: a snapshot that still named the earlier one would make its rightful disconnect look like
 * the retirement this guards against.
 */
export function computeLateCloseViolations(reading: SessionOwnershipLateCloseReading): readonly string[] {
    const { activeGenerationOnPredecessor, activeGenerationBeforeClose, activeGenerationAfterClose } = reading;
    if (activeGenerationBeforeClose === null || activeGenerationBeforeClose === activeGenerationOnPredecessor) {
        return [
            'before the late close the client snapshot did not name the generation of the socket on B ' +
            `(on A alone: ${activeGenerationOnPredecessor ?? 'none'}; after B opened: ${
                activeGenerationBeforeClose ?? 'none'
            })`
        ];
    }
    return activeGenerationAfterClose === activeGenerationBeforeClose
        ? []
        : [
            `the late close changed the session's active connection generation from ${activeGenerationBeforeClose} ` +
            `to ${activeGenerationAfterClose ?? 'none'}`
        ];
}

export function computeOpenSocketViolations(socket: SessionOwnershipProofSocket.State): readonly string[] {
    return socket.open
        ? []
        : [`the session's socket on ${socket.process} is closed (${JSON.stringify(socket.closes)})`];
}

export function computeClosedSocketViolations(socket: SessionOwnershipProofSocket.State): readonly string[] {
    return socket.framesAfterClose === 0
        ? []
        : [`the socket on ${socket.process} received ${socket.framesAfterClose} frames after it closed`];
}

/** A refused upgrade never opened; a retired socket carries a close the proof did not make. */
function isRetiredByServer(socket: SessionOwnershipProofSocket.State): boolean {
    return !socket.open && (!socket.opened || socket.closes.some((close) => close.closedBy === 'server'));
}

function toDeliveryCounts(batch: SessionOwnershipSignalBatch.Observation): string {
    return batch.deliveries.map((delivery) => `${delivery.process} ${delivery.distinctSignals}`).join(', ');
}
