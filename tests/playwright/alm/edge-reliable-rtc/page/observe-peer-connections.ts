import {
    EDGE_DELIVERY_COPY_TYPE_IDS,
    EDGE_TRIAL_CACHED_TYPE_ID,
    EDGE_TRIAL_DATA_TYPE_ID,
    type EdgeTrialFrameArrived,
    type EdgeTrialFrameSent,
    type EdgeTrialPageRecord
} from '../edge-trial-contract.ts';

const SAMPLE_EVERY_MS = 5_000;
const FRAME_ID = /"msgId":"([^"]+)"/;
const TYPE_ID = /"typeId":"([^"]+)"/;
const NEXT_HOP = /"nextHopPeerIds":\["([^"]+)"\]/;
/** The trial's own payload key. The envelope holds the payload as text, so its quotes are escaped. */
const MESSAGE_KEYS = /\bkey\\*":\\*"(p\d+-\d+)/g;
const TRACED_TYPES: readonly string[] = [
    EDGE_TRIAL_DATA_TYPE_ID,
    EDGE_TRIAL_CACHED_TYPE_ID,
    ...EDGE_DELIVERY_COPY_TYPE_IDS
];

export interface ObservedPeerConnections {
    /** Starts to sample the round trips to the API at `apiBaseUrl` and to each connected peer. */
    startSampling(apiBaseUrl: string): void;
    readRecord(): Pick<EdgeTrialPageRecord, 'framesSent' | 'framesArrived' | 'network'>;
}

/**
 * Notes each data and lent frame on the page's data channels, both ways, and samples what the network does to them.
 * Installed before Rallar loads, and above the class the relays replaced, which the init script put there first.
 */
export function observePeerConnections(): ObservedPeerConnections {
    const framesSent: EdgeTrialFrameSent[] = [];
    const framesArrived: (Pick<EdgeTrialFrameArrived, 'frameId' | 'atMs'> & { readonly channel: RTCDataChannel; })[] =
        [];
    /** Whoever the page sends to over a channel is at its other end, and sends what comes out of it. */
    const peerByChannel = new Map<RTCDataChannel, string>();
    const peerRoundTripsMs: number[] = [];
    const serverRoundTripsMs: number[] = [];
    const peerConnectionStates: Record<string, number> = {};
    const connections = new Set<RTCPeerConnection>();
    const observeChannel = (channel: RTCDataChannel): void => {
        channel.addEventListener('message', ({ data }) => {
            const frameId = toTracedFrameId(data);
            if (frameId !== undefined) {
                framesArrived.push({ frameId, atMs: Date.now(), channel });
            }
        });
        const send = channel.send;
        channel.send = ((text: string) => {
            const peerId = peerByChannel.has(channel) ? undefined : NEXT_HOP.exec(text)?.[1];
            if (peerId !== undefined) {
                peerByChannel.set(channel, peerId);
            }
            const frameId = toTracedFrameId(text);
            if (frameId !== undefined) {
                framesSent.push({
                    frameId,
                    keys: [...text.matchAll(MESSAGE_KEYS)].map(([, key]) => key!),
                    toSessionId: NEXT_HOP.exec(text)?.[1] ?? '',
                    atMs: Date.now(),
                    unsentBytes: channel.bufferedAmount
                });
            }
            Reflect.apply(send, channel, [text]);
        }) as RTCDataChannel['send'];
    };
    globalThis.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(configuration?: RTCConfiguration) {
            super(configuration);
            connections.add(this);
            this.addEventListener('datachannel', ({ channel }) => observeChannel(channel));
            this.addEventListener('connectionstatechange', () => {
                peerConnectionStates[this.connectionState] = (peerConnectionStates[this.connectionState] ?? 0) + 1;
            });
        }

        override createDataChannel(label: string, init?: RTCDataChannelInit): RTCDataChannel {
            const channel = super.createDataChannel(label, init);
            observeChannel(channel);
            return channel;
        }

        override close(): void {
            connections.delete(this);
            super.close();
        }
    };
    return {
        startSampling: (apiBaseUrl) => {
            setInterval(() => {
                void readServerRoundTripMs(apiBaseUrl).then((atMs) => serverRoundTripsMs.push(...atMs));
                for (const connection of connections) {
                    void readPeerRoundTripMs(connection).then((atMs) => peerRoundTripsMs.push(...atMs));
                }
            }, SAMPLE_EVERY_MS);
        },
        readRecord: () => ({
            framesSent,
            framesArrived: framesArrived.map(({ frameId, atMs, channel }) => ({
                frameId,
                atMs,
                fromSessionId: peerByChannel.get(channel)
            })),
            network: { peerRoundTripsMs, serverRoundTripsMs, peerConnectionStates }
        })
    };
}

function toTracedFrameId(text: string | ArrayBuffer): string | undefined {
    if (typeof text !== 'string' || !TRACED_TYPES.includes(TYPE_ID.exec(text)?.[1] ?? '')) {
        return undefined;
    }
    return FRAME_ID.exec(text)?.[1];
}

/** None when the request failed, as one does in a long stall. */
async function readServerRoundTripMs(apiBaseUrl: string): Promise<readonly number[]> {
    const startedAtMs = performance.now();
    return await fetch(`${apiBaseUrl}/api/config`, { cache: 'no-store' })
        .then(() => [performance.now() - startedAtMs], () => []);
}

/** Of the last connectivity check of the pair in use; none before there is one. */
async function readPeerRoundTripMs(connection: RTCPeerConnection): Promise<readonly number[]> {
    if (connection.connectionState !== 'connected') {
        return [];
    }
    const reports = [...(await connection.getStats()).values()];
    const pairId = reports.find(({ type }) => type === 'transport')?.selectedCandidatePairId;
    const roundTripSeconds = reports.find(({ id }) => id === pairId)?.currentRoundTripTime;
    return roundTripSeconds === undefined ? [] : [roundTripSeconds * 1_000];
}
