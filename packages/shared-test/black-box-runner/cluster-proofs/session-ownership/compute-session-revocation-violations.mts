import {
    computeRetirementViolations,
    type SessionOwnershipRetirementDeadline
} from './compute-session-ownership-violations.mts';
import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import type { SessionOwnershipSignalBatch } from './session-ownership-signal-batch.mts';

export interface SessionRevocationObservations {
    /** Every socket the session held when it was logged out. */
    readonly sockets: readonly SessionOwnershipProofSocket.State[];
    /** When the server reported the logout effective, and how long it then has to close the sockets. */
    readonly deadline: SessionOwnershipRetirementDeadline;
    /** The batches sent to the session after that report. */
    readonly batches: readonly SessionOwnershipSignalBatch.Observation[];
}

/** No unauthorized receipt: a logged-out session's sockets take no later signal, and the server closes them. */
export function computeSessionRevocationViolations(observed: SessionRevocationObservations): readonly string[] {
    const receipts = observed.batches.flatMap((batch) =>
        batch.deliveries
            .filter((delivery) => delivery.signalFrames > 0)
            .map((delivery) =>
                `${batch.phase} batch: the socket on ${delivery.process} of the logged-out session received ` +
                `${delivery.signalFrames} frames for ${delivery.distinctSignals} of ${batch.signalsSent} signals; expected none`
            )
    );
    return [
        ...receipts,
        ...observed.sockets.flatMap((socket) => computeRetirementViolations(socket, observed.deadline))
    ];
}
