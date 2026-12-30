import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';

/** One socket a session held when it was logged out, as it stood once the scenario had ended. */
export interface RevokedSocketObservation {
    readonly process: SessionOwnershipProofSocket.Process;
    /** Whether the socket is on the process that served the logout request. */
    readonly onServingProcess: boolean;
    /** When the logout frame reached the socket; `null` when none did, as on the serving process, which does not wait for it. */
    readonly logoutFrameAtEpochMs: number | null;
    /** What the server's time to close the socket runs from: the logout's 200 on the serving process, else the frame. */
    readonly closeDueFromEpochMs: number;
    /** The socket's first close; `null` while it is open. */
    readonly close: SessionOwnershipProofSocket.Close | null;
    /** Messages sent after the logout's 200 that the socket received ahead of its logout frame, or without one. */
    readonly messageFramesBeforeLogoutFrame: number;
    /** Those it received behind its logout frame, by the order of its frames and not by their arrival times. */
    readonly messageFramesAfterLogoutFrame: number;
}

export interface SessionRevocationObservations {
    /** The sockets the session held open when it was logged out. */
    readonly sockets: readonly RevokedSocketObservation[];
    /** How long the server has to close a socket, from its `closeDueFromEpochMs`. */
    readonly closeBoundMs: number;
    /**
     * Frames the other session took of messages a logged-out socket sent after its logout frame; `null` when no
     * such socket was open to send.
     */
    readonly relayedFromLoggedOutSocket: number | null;
}

const LOGOUT_CLOSE = { code: 1000, reason: 'auth-logout' } as const;

/**
 * Each way the observations depart from the logout ruling D1141, "Server closes, plus hook" and "Close at once",
 * one named violation per part:
 * - `close`: the server closes each socket of the session, code 1000 and reason `auth-logout`, within the bound:
 *   after the logout's 200 on the process that served it, after the socket's logout frame on another;
 * - `serving-process receipt`: on the process that served the logout, no message sent after its 200 reaches a
 *   socket of the session;
 * - `peer receipt`: on another process, no message reaches a socket of the session after that socket's logout frame;
 * - `relay after logout`: a message is not relayed that a socket of the session sends after the 200 on the
 *   process that served the logout, or after its logout frame on another.
 *
 * A message that a peer's socket takes or sends between the 200 and its logout frame is the ruling's stated limit,
 * not a violation.
 */
export function computeSessionRevocationViolations(observed: SessionRevocationObservations): readonly string[] {
    const relayed = observed.relayedFromLoggedOutSocket ?? 0;
    return [
        ...observed.sockets.flatMap((socket) => computeLogoutCloseViolations(socket, observed.closeBoundMs)),
        ...observed.sockets.flatMap(computeReceiptViolations),
        ...(relayed === 0
            ? []
            : [`relay after logout: ${relayed} frames of messages a logged-out socket sent were relayed; expected none`])
    ];
}

function computeLogoutCloseViolations(socket: RevokedSocketObservation, closeBoundMs: number): readonly string[] {
    const { close } = socket;
    if (close === null || close.closedBy !== 'server') {
        const standing = close === null ? 'still open' : 'closed by the proof';
        return [`close: the server did not close the socket on ${socket.process} (${standing})`];
    }
    const afterMs = close.closedAtEpochMs - socket.closeDueFromEpochMs;
    return [
        ...(close.code === LOGOUT_CLOSE.code && close.reason === LOGOUT_CLOSE.reason
            ? []
            : [
                `close: the socket on ${socket.process} closed with ${close.code} '${close.reason}'; ` +
                `expected ${LOGOUT_CLOSE.code} '${LOGOUT_CLOSE.reason}'`
            ]),
        ...(afterMs <= closeBoundMs
            ? []
            : [
                `close: the socket on ${socket.process} closed ${afterMs} ms after ` +
                `${socket.onServingProcess ? 'the logout\'s 200' : 'its logout frame'}; ` +
                `expected within ${closeBoundMs} ms`
            ])
    ];
}

function computeReceiptViolations(socket: RevokedSocketObservation): readonly string[] {
    const received = socket.onServingProcess
        ? socket.messageFramesBeforeLogoutFrame + socket.messageFramesAfterLogoutFrame
        : socket.messageFramesAfterLogoutFrame;
    if (received === 0) {
        return [];
    }
    return socket.onServingProcess
        ? [
            `serving-process receipt: the socket on ${socket.process} received ${received} message frames after ` +
            `the logout's 200; expected none`
        ]
        : [
            `peer receipt: the socket on ${socket.process} received ${received} message frames after its logout ` +
            `frame; expected none`
        ];
}
