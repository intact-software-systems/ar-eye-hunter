import assert from 'node:assert/strict';
import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import { waitForOutcome } from './wait-for-outcome.mts';

/** What a socket receives for its own connect. */
const CONNECT_FRAME_TOPICS = ['client-state.snapshot', 'client-state.event'];
const CONNECT_FRAMES_TIMEOUT_MS = 10_000;

/** Waits for the frames of the socket's own connect, so a client-state frame it takes later is not one of them. */
export async function assertConnectFramesArrived(socket: SessionOwnershipProofSocket): Promise<void> {
    const arrived = await waitForOutcome(
        () => CONNECT_FRAME_TOPICS.every((topicId) => socket.getFramePositions(topicId).length > 0),
        CONNECT_FRAMES_TIMEOUT_MS
    );
    assert.ok(arrived, 'The socket on B received the snapshot and event of its own connect');
}
