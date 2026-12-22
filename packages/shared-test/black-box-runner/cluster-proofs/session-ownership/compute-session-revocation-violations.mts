import type { SessionOwnershipSignalBatch } from './session-ownership-signal-batch.mts';

/**
 * No unauthorized receipt: no socket of a logged-out session takes a signal sent after the server reported the
 * logout. The sockets stand for a client that does not cooperate: one that keeps its socket open past the logout
 * frame. Whether the server owes such a socket a close is not ruled, so the close is a reading, not a violation.
 */
export function computeSessionRevocationViolations(
    batches: readonly SessionOwnershipSignalBatch.Observation[]
): readonly string[] {
    return batches.flatMap((batch) =>
        batch.deliveries
            .filter((delivery) => delivery.signalFrames > 0)
            .map((delivery) =>
                `${batch.phase} batch: the socket on ${delivery.process} of the logged-out session received ` +
                `${delivery.signalFrames} frames for ${delivery.distinctSignals} of ${batch.signalsSent} signals; expected none`
            )
    );
}
