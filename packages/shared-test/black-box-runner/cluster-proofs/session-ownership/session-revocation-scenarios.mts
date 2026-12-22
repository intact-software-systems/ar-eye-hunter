import { AppTopics } from '@shared/api/api-config.ts';
import assert from 'node:assert/strict';
import {
    computeSessionRevocationViolations,
    type RevokedSocketObservation
} from './compute-session-revocation-violations.mts';
import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import { SESSION_RETIREMENT_BOUND_MS, type SessionOwnershipScenario } from './session-ownership-scenario.mts';
import type { SessionOwnershipTrial } from './session-ownership-trial.mts';
import { waitForOutcome } from './wait-for-outcome.mts';

/** How long a batch to or from a logged-out session is given to arrive on a socket the server left open. */
const REVOKED_DELIVERY_TIMEOUT_MS = 2_000;
/** How long the logout frame has to reach each socket of the session, as in the auth logout proof. */
const LOGOUT_FRAME_TIMEOUT_MS = 10_000;
const LOGOUT_TOPIC_ID = 'auth.session.logout';
/** The process the trial logs a session out on. */
const SERVING_PROCESS: SessionOwnershipProofSocket.Process = 'A';

type RevokedSockets = 'only-socket' | 'stale-and-current';

/**
 * (h) The recipient is logged out on A, as the auth logout proof logs a session out, holding its only socket on
 * A, or a stale socket on A and a current one on B. Its sockets stay open past the logout frame, as a client that
 * does not cooperate would keep them. The sender on C sends to it the instant the server reported the logout and
 * again once the server closed the sockets or the bound passed; then each socket still open sends to the sender.
 *
 * The property is the maintainer's logout ruling of 2026-12-22, "server closes, plus hook", whose decision entry
 * arrives with the logout pull request: the server closes each socket when the logout frame is written to it, the
 * process that served the logout delivers nothing after its 200, a peer delivers nothing after the socket's logout
 * frame, and nothing a logged-out socket sends is relayed. What a peer's socket takes between the 200 and its
 * logout frame is the ruling's stated limit, kept as a reading.
 *
 * Two future states are provided for. Once the ownership view closes the stale socket at the handover, it is
 * closed before the logout: the scenario waits the handover bound for that close, records it, and judges the
 * sockets that remain. Once the server closes a logged-out socket, none is open to send from: "relay after
 * logout" is then recorded as not exercised and needs a send raced against the close to be put to the server.
 */
async function proveRevocation(trial: SessionOwnershipTrial, held: RevokedSockets): Promise<readonly string[]> {
    const parties = await trial.connectParties({ recipientOn: SERVING_PROCESS, senderOn: 'C' });
    const sockets = held === 'only-socket' ? [parties.predecessor] : await holdStaleAndCurrent(trial, parties);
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
    const framed = await waitForOutcome(
        () => sockets.every((socket) => socket.getFramePositions(LOGOUT_TOPIC_ID).length > 0),
        LOGOUT_FRAME_TIMEOUT_MS
    );
    assert.ok(framed, 'The logout frame reaches every socket the session held open');
    await waitForOutcome(() => sockets.every((socket) => !socket.open), SESSION_RETIREMENT_BOUND_MS);
    await trial.sendBatch(parties, plan);
    const relayedFromLoggedOutSocket = await sendFromLoggedOutSockets(trial, parties, sockets);
    const observed = sockets.map(toRevokedSocketObservation);
    trial.setReadings({ loggedOutAtEpochMs, relayedFromLoggedOutSocket });
    for (const socket of observed) {
        trial.setReadings(toSocketReadings(socket, loggedOutAtEpochMs));
    }
    return computeSessionRevocationViolations({
        sockets: observed,
        closeBoundMs: SESSION_RETIREMENT_BOUND_MS,
        relayedFromLoggedOutSocket
    });
}

/**
 * Connects the recipient on B beside its socket on A and answers the sockets it then holds open. The server has
 * the handover bound to close the stale socket on A; one it closed takes no logout frame and is not judged again.
 */
async function holdStaleAndCurrent(
    trial: SessionOwnershipTrial,
    parties: SessionOwnershipTrial.Parties
): Promise<readonly SessionOwnershipProofSocket[]> {
    const stale = parties.predecessor;
    const current = await trial.openSocket(parties.recipient, 'B');
    trial.setHandover();
    const staleSocketClosedAtHandover = await waitForOutcome(() => stale.closedByServer, SESSION_RETIREMENT_BOUND_MS);
    trial.setReadings({ staleSocketClosedAtHandover });
    assert.ok(current.open, 'The session holds its current socket on B when it is logged out');
    return staleSocketClosedAtHandover ? [current] : [stale, current];
}

/**
 * Each socket of the logged-out session that is still open sends a batch to the other session. Answers the frames
 * that session took of them; `null`, recorded as not exercised, when the server had closed every socket.
 */
async function sendFromLoggedOutSockets(
    trial: SessionOwnershipTrial,
    parties: SessionOwnershipTrial.Parties,
    sockets: readonly SessionOwnershipProofSocket[]
): Promise<number | null> {
    const open = sockets.filter((socket) => socket.open);
    if (open.length === 0) {
        trial.addNotExercised('relay after logout: the server had closed every socket of the logged-out session');
        return null;
    }
    let relayed = 0;
    for (const socket of open) {
        const batch = await trial.sendBatch(
            {
                recipient: parties.senderSession,
                predecessor: parties.sender,
                senderSession: parties.recipient,
                sender: socket
            },
            {
                phase: 'revoked',
                recipientSockets: [parties.sender],
                isSettled: (sent) => sent.isWholeOn(parties.sender),
                timeoutMs: REVOKED_DELIVERY_TIMEOUT_MS,
                senderRefusal: 'allowed'
            }
        );
        relayed += batch.deliveries[0]?.signalFrames ?? 0;
    }
    return relayed;
}

/** Every signal frame on these sockets is of a batch sent after the logout's 200: no batch is sent before it. */
function toRevokedSocketObservation(socket: SessionOwnershipProofSocket): RevokedSocketObservation {
    const logoutFramePosition = socket.getFramePositions(LOGOUT_TOPIC_ID)[0]!;
    const signalPositions = socket.getFramePositions(AppTopics.rtcSignaling);
    const before = signalPositions.filter((position) => position < logoutFramePosition).length;
    return {
        process: socket.process,
        onServingProcess: socket.process === SERVING_PROCESS,
        logoutFrameAtEpochMs: socket.getArrivalsEpochMs(LOGOUT_TOPIC_ID)[0]!,
        close: socket.closes[0] ?? null,
        signalFramesBeforeLogoutFrame: before,
        signalFramesAfterLogoutFrame: signalPositions.length - before
    };
}

function toSocketReadings(
    socket: RevokedSocketObservation,
    loggedOutAtEpochMs: number
): Readonly<Record<string, SessionOwnershipTrial.Reading>> {
    const name = `socketOn${socket.process}`;
    return {
        [`${name}LogoutFrameAfterLogoutMs`]: socket.logoutFrameAtEpochMs - loggedOutAtEpochMs,
        [`${name}SignalFramesBeforeLogoutFrame`]: socket.signalFramesBeforeLogoutFrame,
        [`${name}SignalFramesAfterLogoutFrame`]: socket.signalFramesAfterLogoutFrame,
        [`${name}ClosedBy`]: socket.close?.closedBy ?? null,
        [`${name}ClosedAfterLogoutFrameMs`]: socket.close === null
            ? null
            : socket.close.closedAtEpochMs - socket.logoutFrameAtEpochMs
    };
}

/** A session that is logged out while it holds sockets: the logout ruling of 2026-12-22. */
export const SESSION_REVOCATION_SCENARIOS: readonly SessionOwnershipScenario[] = [
    {
        name: 'revocation',
        property: 'a session with one socket on A is logged out on A: the server closes the socket (1000, ' +
            'auth-logout) within the bound after its logout frame, no signal sent after the 200 reaches it, and ' +
            'no signal it sends after the frame is relayed',
        prove: (trial) => proveRevocation(trial, 'only-socket')
    },
    {
        name: 'revocation-stale-socket',
        property: 'a session with a stale socket on A and a current one on B is logged out on A: the server ' +
            'closes each it had not closed at the handover (1000, auth-logout) within the bound after its ' +
            'logout frame, no signal sent after the 200 reaches the one on A, none reaches the one on B after ' +
            'its logout frame, and no signal either sends after its frame is relayed',
        prove: (trial) => proveRevocation(trial, 'stale-and-current')
    }
];
