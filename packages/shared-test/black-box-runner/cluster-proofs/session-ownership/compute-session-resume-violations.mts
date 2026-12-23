import {
    computeRetirementViolations,
    type SessionOwnershipRetirementDeadline
} from './compute-session-ownership-violations.mts';
import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';

export interface SessionResumeObservations {
    /** The socket of a session on a process that was paused while the session moved to another process. */
    readonly socket: SessionOwnershipProofSocket.State;
    /** When the process resumed, and how long it then has to close the socket. */
    readonly deadline: SessionOwnershipRetirementDeadline;
    /** Frames of any topic the socket took after the resume. */
    readonly framesAfterResume: number;
    /** Those of them that name the session's later connection generation. */
    readonly successorGenerationFramesAfterResume: number;
}

/**
 * A process that resumes past its lease is fenced: it writes nothing more to a socket whose session another process
 * owns, least of all state of the later generation, and it closes that socket within the bound.
 */
export function computeSessionResumeViolations(observed: SessionResumeObservations): readonly string[] {
    const { socket, framesAfterResume, successorGenerationFramesAfterResume } = observed;
    return [
        ...(framesAfterResume === 0
            ? []
            : [
                `the socket on ${socket.process} received ${framesAfterResume} frames after its process resumed, ` +
                `${successorGenerationFramesAfterResume} of them naming the session's later generation; expected none`
            ]),
        ...computeRetirementViolations(socket, observed.deadline)
    ];
}
