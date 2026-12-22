import { computeSessionRevocationViolations } from './compute-session-revocation-violations.mts';
import { SESSION_RETIREMENT_BOUND_MS, type SessionOwnershipScenario } from './session-ownership-scenario.mts';
import type { SessionOwnershipTrial } from './session-ownership-trial.mts';
import { waitForOutcome } from './wait-for-outcome.mts';

/** How long a batch sent to a logged-out session is given to arrive on a socket the server left open. */
const REVOKED_DELIVERY_TIMEOUT_MS = 2_000;

type RevokedSockets = 'only-socket' | 'stale-and-current';

/**
 * (h) The recipient is logged out on A, as the auth logout proof logs a session out, and the sender on C sends to
 * it: one batch the instant the server reported the logout, one once the server closed the session's sockets or
 * the bound passed. The session holds its only socket on A, or a stale socket on A and a current one on B.
 */
async function proveRevocation(trial: SessionOwnershipTrial, held: RevokedSockets): Promise<readonly string[]> {
    const parties = await trial.connectParties({ recipientOn: 'A', senderOn: 'C' });
    const sockets = held === 'only-socket'
        ? [parties.predecessor]
        : [parties.predecessor, await trial.openSocket(parties.recipient, 'B')];
    if (held === 'stale-and-current') {
        trial.setHandover();
    }
    const loggedOutAtEpochMs = await trial.writeLogout(parties.recipient);
    const plan: SessionOwnershipTrial.BatchPlan = {
        phase: 'revoked',
        recipientSockets: sockets,
        isSettled: (batch) => sockets.some((socket) => batch.isWholeOn(socket)),
        timeoutMs: REVOKED_DELIVERY_TIMEOUT_MS,
        // A server that refuses the sender a signal for a logged-out session delivers nothing, which is the property.
        senderRefusal: 'allowed'
    };
    await trial.sendBatch(parties, plan);
    await waitForOutcome(() => sockets.every((socket) => !socket.open), SESSION_RETIREMENT_BOUND_MS);
    await trial.sendBatch(parties, plan);
    trial.setReadings({ loggedOutAtEpochMs });
    return computeSessionRevocationViolations({
        sockets: sockets.map((socket) => socket.toState()),
        deadline: { event: 'logout', sinceEpochMs: loggedOutAtEpochMs, boundMs: SESSION_RETIREMENT_BOUND_MS },
        batches: trial.getBatches()
    });
}

/** A session that is logged out while it holds sockets: no unauthorized receipt. */
export const SESSION_REVOCATION_SCENARIOS: readonly SessionOwnershipScenario[] = [
    {
        name: 'revocation',
        property: 'once the server reported the logout of a session with one socket on A, no signal sent to the ' +
            'session arrives on it, and the server closes it within the bound',
        prove: (trial) => proveRevocation(trial, 'only-socket')
    },
    {
        name: 'revocation-stale-socket',
        property: 'once the server reported the logout of a session with a stale socket on A and a current one on ' +
            'B, no signal sent to the session arrives on either, and the server closes both within the bound',
        prove: (trial) => proveRevocation(trial, 'stale-and-current')
    }
];
