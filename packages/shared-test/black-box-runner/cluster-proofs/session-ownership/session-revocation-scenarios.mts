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
/** How long the logout frame has to reach the session's socket on a peer process, as in the auth logout proof. */
const LOGOUT_FRAME_TIMEOUT_MS = 10_000;
const LOGOUT_TOPIC_ID = 'auth.session.logout';
/** The process the trial logs a session out on. */
const SERVING_PROCESS: SessionOwnershipProofSocket.Process = 'A';

type RevokedSockets = 'only-socket' | 'stale-and-current';

/**
 * (h) The recipient is logged out on A, as the auth logout proof logs a session out, holding its only socket on
 * A, or a stale socket on A and a current one on B. The proof closes none of them, as a client that does not
 * cooperate would not. The sender on C sends to it the instant the server reported the logout and again once the
 * server closed the sockets or the bound passed; then each socket still open sends to the sender.
 *
 * The property is the logout ruling D1141: the process that served the logout closes its socket at once, without
 * waiting for a logout frame, and delivers and relays nothing after its 200; a peer closes its socket once the
 * frame is written to it, and delivers and relays nothing after that frame. What a peer's socket takes or sends
 * between the 200 and its logout frame is the ruling's stated limit; what it takes is kept as a reading.
 *
 * The server closes the stale socket at the handover, so before the logout: the scenario waits the handover bound for
 * that close, records it, and judges the sockets that remain. With every logged-out
 * socket closed none is open to send from: "relay after logout" is then recorded as not exercised.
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
        () => sockets.every((socket) => isOnServingProcess(socket) || hasLogoutFrame(socket)),
        LOGOUT_FRAME_TIMEOUT_MS
    );
    assert.ok(framed, 'The logout frame reaches every socket the session held open on a peer process');
    await waitForOutcome(() => sockets.every((socket) => !socket.open), SESSION_RETIREMENT_BOUND_MS);
    await trial.sendBatch(parties, plan);
    const relayedFromLoggedOutSocket = await sendFromLoggedOutSockets(trial, parties, sockets);
    const observed = sockets.map((socket) => toRevokedSocketObservation(socket, loggedOutAtEpochMs));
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

function isOnServingProcess(socket: SessionOwnershipProofSocket): boolean {
    return socket.process === SERVING_PROCESS;
}

function hasLogoutFrame(socket: SessionOwnershipProofSocket): boolean {
    return socket.getFramePositions(LOGOUT_TOPIC_ID).length > 0;
}

/** Every signal frame on these sockets is of a batch sent after the logout's 200: no batch is sent before it. */
function toRevokedSocketObservation(
    socket: SessionOwnershipProofSocket,
    loggedOutAtEpochMs: number
): RevokedSocketObservation {
    const logoutFramePosition = socket.getFramePositions(LOGOUT_TOPIC_ID)[0] ?? Number.POSITIVE_INFINITY;
    const logoutFrameAtEpochMs = socket.getArrivalsEpochMs(LOGOUT_TOPIC_ID)[0] ?? null;
    const signalPositions = socket.getFramePositions(AppTopics.rtcSignaling);
    const before = signalPositions.filter((position) => position < logoutFramePosition).length;
    const onServingProcess = isOnServingProcess(socket);
    return {
        process: socket.process,
        onServingProcess,
        logoutFrameAtEpochMs,
        closeDueFromEpochMs: onServingProcess ? loggedOutAtEpochMs : socket.getArrivalsEpochMs(LOGOUT_TOPIC_ID)[0]!,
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
        [`${name}LogoutFrameAfterLogoutMs`]: socket.logoutFrameAtEpochMs === null
            ? null
            : socket.logoutFrameAtEpochMs - loggedOutAtEpochMs,
        [`${name}SignalFramesBeforeLogoutFrame`]: socket.signalFramesBeforeLogoutFrame,
        [`${name}SignalFramesAfterLogoutFrame`]: socket.signalFramesAfterLogoutFrame,
        [`${name}ClosedBy`]: socket.close?.closedBy ?? null,
        [`${name}ClosedAfterDueMs`]: socket.close === null
            ? null
            : socket.close.closedAtEpochMs - socket.closeDueFromEpochMs
    };
}

/** A session that is logged out while it holds sockets: the logout ruling D1141. */
export const SESSION_REVOCATION_SCENARIOS: readonly SessionOwnershipScenario[] = [
    {
        name: 'revocation',
        property: 'a session with one socket on A is logged out on A: the server closes the socket (1000, ' +
            'auth-logout) within the bound after the 200, no signal sent after the 200 reaches it, and no signal ' +
            'it sends after the 200 is relayed',
        waitsOutLossBound: false,
        prove: (trial) => proveRevocation(trial, 'only-socket')
    },
    {
        name: 'revocation-stale-socket',
        property: 'a session with a stale socket on A and a current one on B is logged out on A: the server ' +
            'closes each it had not closed at the handover (1000, auth-logout), on A within the bound after the ' +
            '200 and on B after its logout frame, no signal sent after the 200 reaches the one on A, none reaches ' +
            'the one on B after its logout frame, and no signal is relayed that the one on A sends after the 200 ' +
            'or the one on B after its logout frame',
        waitsOutLossBound: false,
        prove: (trial) => proveRevocation(trial, 'stale-and-current')
    }
];
