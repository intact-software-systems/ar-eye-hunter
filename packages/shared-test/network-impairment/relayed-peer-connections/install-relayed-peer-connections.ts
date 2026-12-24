/** What a page's peer connections ask of the test that relays them, through the binding the test exposed. */
export type RelayedPeerConnectionRequest =
    /** A candidate this page gathered, so that its port has a name before another page hears of it. No answer. */
    | Readonly<{ kind: 'local-candidate'; peerConnectionId: string; candidate: string; }>
    /** A candidate from another peer. The answer is the candidate to add in its place, or null to add none. */
    | Readonly<{ kind: 'remote-candidate'; candidate: string; }>
    /** A session description from another peer. The answer is the description to apply in its place. */
    | Readonly<{ kind: 'remote-description'; sdp: string; }>;

/**
 * Replaces the page's `RTCPeerConnection` with one that never tells the browser where a remote peer really is:
 * every remote candidate, handed over alone or inside a session description, is first exchanged for its stand-in
 * through the binding named `bindingName`. The page's own code is not changed and sees its own candidates and the
 * same results as before, later by the time of one answer.
 *
 * Remote candidates and descriptions reach the browser in the order the page handed them over. Another operation
 * the page starts without awaiting an earlier `setRemoteDescription` could run before it; a page that awaits each
 * signalling step, as the specification's examples do, is unaffected. The deprecated callback forms of the two
 * methods are not served: their callbacks are never called.
 *
 * Serialized by Playwright before any page script runs; it can use nothing imported.
 */
export function installRelayedPeerConnections(bindingName: string): void {
    const askRelay = (request: RelayedPeerConnectionRequest): Promise<string | null> =>
        Reflect.get(window, bindingName)(request);
    const documentId = `${performance.timeOrigin}:${Math.random()}`;
    let peerConnectionCount = 0;
    const lastRemoteOperationByPeerConnection = new WeakMap<RTCPeerConnection, Promise<void>>();
    /** After every earlier remote operation of the peer connection has settled, whether it succeeded or failed. */
    const runInOrder = (peerConnection: RTCPeerConnection, run: () => Promise<void>): Promise<void> => {
        const operation = (lastRemoteOperationByPeerConnection.get(peerConnection) ?? Promise.resolve()).then(run);
        lastRemoteOperationByPeerConnection.set(peerConnection, operation.catch(() => undefined));
        return operation;
    };

    window.RTCPeerConnection = class extends window.RTCPeerConnection {
        constructor(configuration?: RTCConfiguration) {
            super(configuration);
            peerConnectionCount += 1;
            const peerConnectionId = `${documentId}/${peerConnectionCount}`;
            this.addEventListener('icecandidate', ({ candidate }) => {
                if (candidate?.candidate) {
                    void askRelay({ kind: 'local-candidate', peerConnectionId, candidate: candidate.candidate });
                }
            });
        }

        override addIceCandidate(candidate?: RTCIceCandidateInit | null): Promise<void> {
            return runInOrder(this, async () => {
                // Without candidate text it is the end of the candidates, which names no address.
                if (!candidate?.candidate) {
                    return super.addIceCandidate(candidate);
                }
                const standIn = await askRelay({ kind: 'remote-candidate', candidate: candidate.candidate });
                if (standIn !== null) {
                    const { sdpMid, sdpMLineIndex, usernameFragment } = candidate;
                    await super.addIceCandidate({ candidate: standIn, sdpMid, sdpMLineIndex, usernameFragment });
                }
            });
        }

        override setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
            return runInOrder(this, async () => {
                // A rollback carries no description.
                if (!description.sdp) {
                    return super.setRemoteDescription(description);
                }
                const sdp = await askRelay({ kind: 'remote-description', sdp: description.sdp });
                // Without an answer nothing is applied: the description as it came names the peer's real address.
                await super.setRemoteDescription({ type: description.type, sdp: sdp ?? '' });
            });
        }
    };
}
