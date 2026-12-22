import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';

/** One socket a session held when it was logged out, as it stood once the scenario had ended. */
export interface RevokedSocketObservation {
    readonly process: SessionOwnershipProofSocket.Process;
    /** Whether the socket is on the process that served the logout request. */
    readonly onServingProcess: boolean;
    /** When the logout frame reached the socket. */
    readonly logoutFrameAtEpochMs: number;
    /** The socket's first close; `null` while it is open. */
    readonly close: SessionOwnershipProofSocket.Close | null;
    /** Signals sent after the server reported the logout that the socket received ahead of its logout frame. */
    readonly signalFramesBeforeLogoutFrame: number;
    /** Those it received behind its logout frame, by the order of its frames and not by their arrival times. */
    readonly signalFramesAfterLogoutFrame: number;
}

export interface SessionRevocationObservations {
    /** The sockets the session held open when it was logged out. */
    readonly sockets: readonly RevokedSocketObservation[];
    /** How long after a socket's logout frame the server has to close it. */
    readonly closeBoundMs: number;
    /**
     * Frames the other session took of signals a logged-out socket sent after its logout frame; `null` when no
     * such socket was open to send.
     */
    readonly relayedFromLoggedOutSocket: number | null;
}

const LOGOUT_CLOSE = { code: 1000, reason: 'auth-logout' } as const;

/**
 * Each way the observations depart from the maintainer's logout ruling of 2026-12-22, "server closes, plus hook"
 * (its decision entry arrives with the logout pull request), one named violation per part:
 * - `close`: the server closes each socket of the session, code 1000 and reason `auth-logout`, within the bound
 *   after the logout frame reached it;
 * - `serving-process receipt`: on the process that served the logout, no signal sent after its 200 reaches a
 *   socket of the session;
 * - `peer receipt`: on another process, no signal reaches a socket of the session after that socket's logout frame;
 * - `relay after logout`: a signal a socket of the session sends after its logout frame is not relayed.
 *
 * A signal that reaches a peer's socket between the 200 and that socket's logout frame is the ruling's stated
 * limit: a reading, not a violation.
 */
export function computeSessionRevocationViolations(observed: SessionRevocationObservations): readonly string[] {
    const relayed = observed.relayedFromLoggedOutSocket ?? 0;
    return [
        ...observed.sockets.flatMap((socket) => computeLogoutCloseViolations(socket, observed.closeBoundMs)),
        ...observed.sockets.flatMap(computeReceiptViolations),
        ...(relayed === 0
            ? []
            : [`relay after logout: ${relayed} frames of signals a logged-out socket sent were relayed; expected none`])
    ];
}

function computeLogoutCloseViolations(socket: RevokedSocketObservation, closeBoundMs: number): readonly string[] {
    const { close } = socket;
    if (close === null || close.closedBy !== 'server') {
        const standing = close === null ? 'still open' : 'closed by the proof';
        return [`close: the server did not close the socket on ${socket.process} (${standing})`];
    }
    const afterMs = close.closedAtEpochMs - socket.logoutFrameAtEpochMs;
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
                `close: the socket on ${socket.process} closed ${afterMs} ms after its logout frame; ` +
                `expected within ${closeBoundMs} ms`
            ])
    ];
}

function computeReceiptViolations(socket: RevokedSocketObservation): readonly string[] {
    const received = socket.onServingProcess
        ? socket.signalFramesBeforeLogoutFrame + socket.signalFramesAfterLogoutFrame
        : socket.signalFramesAfterLogoutFrame;
    if (received === 0) {
        return [];
    }
    return socket.onServingProcess
        ? [
            `serving-process receipt: the socket on ${socket.process} received ${received} signal frames after ` +
            `the logout's 200; expected none`
        ]
        : [
            `peer receipt: the socket on ${socket.process} received ${received} signal frames after its logout ` +
            `frame; expected none`
        ];
}
