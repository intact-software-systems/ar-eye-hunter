type NativeConnection = Pick<RTCPeerConnection, 'addIceCandidate'>;

const CANDIDATE_LINE = /^a=(candidate:.*)\r\n/gm;

/**
 * Keeps new connections to chosen peers from coming up. The platform dials and signals as ever, but the browser gets no
 * address of the other page, so it can try none. A connection that is up already is not touched.
 */
export class HeldRtcLinks {
    private readonly readConnection: (peerId: string) => NativeConnection | undefined;
    private readonly addressesByPeerId = new Map<string, Map<NativeConnection, RTCIceCandidateInit[]>>();
    private readonly nativeAddIceCandidate: RTCPeerConnection['addIceCandidate'];

    constructor(readConnection: (peerId: string) => NativeConnection | undefined) {
        this.readConnection = readConnection;
        this.nativeAddIceCandidate = RTCPeerConnection.prototype.addIceCandidate;
    }

    start(): void {
        const holdAddress = this.holdAddress.bind(this);
        const { nativeAddIceCandidate } = this;
        const { setRemoteDescription } = RTCPeerConnection.prototype;
        RTCPeerConnection.prototype.addIceCandidate = async function (
            this: RTCPeerConnection,
            candidate?: RTCIceCandidateInit | null
        ) {
            if (!candidate || !holdAddress(this, candidate)) {
                await Reflect.apply(nativeAddIceCandidate, this, [candidate]);
            }
        };
        RTCPeerConnection.prototype.setRemoteDescription = async function (
            this: RTCPeerConnection,
            description: RTCSessionDescriptionInit
        ) {
            const sdp = description.sdp?.replace(
                CANDIDATE_LINE,
                (line, candidate: string) => holdAddress(this, { candidate, sdpMLineIndex: 0 }) ? '' : line
            );
            await Reflect.apply(setRemoteDescription, this, [{ type: description.type, sdp }]);
        };
    }

    hold(peerId: string): void {
        this.addressesByPeerId.set(peerId, new Map());
    }

    /** Hands each connection the addresses it was not given, as when the way between two pages is free again. */
    async release(peerId: string): Promise<void> {
        const held = this.addressesByPeerId.get(peerId) ?? new Map<NativeConnection, RTCIceCandidateInit[]>();
        this.addressesByPeerId.delete(peerId);
        const current = this.readConnection(peerId);
        const addresses = current === undefined ? [] : held.get(current) ?? [];
        for (const address of addresses) {
            await Reflect.apply(this.nativeAddIceCandidate, current, [address]);
        }
    }

    private holdAddress(connection: NativeConnection, candidate: RTCIceCandidateInit): boolean {
        for (const [peerId, addressesByConnection] of this.addressesByPeerId) {
            if (this.readConnection(peerId) === connection) {
                addressesByConnection.set(connection, [...addressesByConnection.get(connection) ?? [], candidate]);
                return true;
            }
        }
        return false;
    }
}
