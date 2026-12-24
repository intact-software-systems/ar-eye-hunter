import type { Browser, BrowserContext, BrowserContextOptions, JSHandle, Page } from '@playwright/test';

import { NetworkImpairmentDatagramRelay } from '../../../../packages/shared-test/network-impairment/network-impairment-datagram-relay.ts';
import type { NetworkImpairment } from '../../../../packages/shared-test/network-impairment/network-impairment.ts';
import { initRelayedPeerConnections } from '../../../../packages/shared-test/network-impairment/relayed-peer-connections/init-relayed-peer-connections.ts';
import { RelayedPeerEndpoints } from '../../../../packages/shared-test/network-impairment/relayed-peer-connections/relayed-peer-endpoints.ts';

/** What one page hands the test for the other page, as a signalling server would carry it. */
type PeerSignal =
    | Readonly<{ description: RTCSessionDescriptionInit; }>
    | Readonly<{ candidate: RTCIceCandidateInit; }>;

/** The two data channels of a pair, as the product's two lanes: one reliable and ordered, one neither. */
interface PeerChannels {
    readonly reliable: RTCDataChannel;
    readonly unreliable: RTCDataChannel;
}

/** One page's peer connection while it connects. */
interface ConnectingPeer {
    readonly connection: RTCPeerConnection;
    /** Whether a gathered candidate is sent on alone: an offerer's first ones travel in its offer instead. */
    sendsCandidates: boolean;
    /** Both channels, once both are open on this side. */
    readonly opened: Promise<PeerChannels>;
}

/** What a peer received since it was last asked. */
export interface PeerReceipt {
    /** The numbers that arrived on each channel, in arrival order. */
    readonly unreliableNumbers: number[];
    readonly reliableNumbers: number[];
    /** The binary messages that arrived on the reliable channel: their bytes, and the sum of every byte. */
    bulkBytes: number;
    bulkByteSum: number;
}

/** One connected page of a pair, in that page. */
export interface RelayedPeer extends PeerChannels {
    readonly connection: RTCPeerConnection;
    /** Asks the peer on the reliable channel for its receipt; resolves when the answer is back. */
    ask(): Promise<PeerReceipt>;
}

/** The address and port of the candidates a peer connection settled on, from its statistics. */
export interface SelectedCandidatePair {
    readonly localPort: number;
    readonly remoteAddress: string;
    readonly remotePort: number;
}

export interface PeerBulkOutcome {
    /** The sender's `bufferedAmount` in the turn that sent every chunk. */
    readonly peakBufferedAmount: number;
    /** From the first send until the receiver's receipt for every byte was back at the sender. */
    readonly deliveredAfterMs: number;
    readonly receipt: PeerReceipt;
}

/** Two pages in separate browser contexts, connected to each other through one datagram relay and nothing else. */
export interface RelayedPeerPair {
    readonly relay: NetworkImpairmentDatagramRelay;
    readonly endpoints: RelayedPeerEndpoints;
    /** The page that made the offer and created both channels; `alice` owns its ports. */
    readonly alice: JSHandle<RelayedPeer>;
    /** The page that answered; `bob` owns its ports. */
    readonly bob: JSHandle<RelayedPeer>;
    close(): Promise<void>;
}

declare global {
    interface Window {
        /** On a page of a relayed pair: hands a signal to the test, which hands it to the other page. */
        sendSignalToPeer?: (signal: PeerSignal) => Promise<void>;
    }
}

/** The size of each message of a bulk send, and the byte at each index of it. */
export const PEER_BULK_CHUNK_BYTES = 16_384;
export const PEER_BULK_BYTE_MODULUS = 251;

/**
 * Opens the pair and waits until both channels are open on both pages. The pages are blank and load no product
 * code. The test carries each description and candidate from one page to the other as data, and each page hands
 * them to its own `RTCPeerConnection`, as a signalling client would.
 *
 * The offer is sent once the offering page has gathered a candidate, so the answering page holds one before it
 * gathers its own, as the product's answering side does when candidates queued for it are flushed. Chromium then
 * sends the answerer's first connectivity check before the page has heard of the port it leaves from, which is the
 * order a relay must take: packet first, owner second.
 */
export async function openRelayedPeerPair(
    browser: Browser,
    impairment: NetworkImpairment,
    contextOptions: BrowserContextOptions
): Promise<RelayedPeerPair> {
    const relay = NetworkImpairmentDatagramRelay.createDefault(impairment).fold(
        (issues) => {
            throw new Error(`The impairment was refused: ${issues.join('; ')}`);
        },
        (created) => created
    );
    const endpoints = RelayedPeerEndpoints.createDefault(relay);
    const contexts: BrowserContext[] = [];
    const openRelayedPage = async (pageLabel: string): Promise<Page> => {
        const context = await browser.newContext(contextOptions);
        contexts.push(context);
        await initRelayedPeerConnections({ target: context, pageLabel, endpoints });
        return context.newPage();
    };
    const alicePage = await openRelayedPage('alice');
    const bobPage = await openRelayedPage('bob');
    const alice = await alicePage.evaluateHandle(startConnectingPeer, true);
    const bob = await bobPage.evaluateHandle(startConnectingPeer, false);
    await alicePage.exposeFunction('sendSignalToPeer', createSignalDelivery(bob));
    await bobPage.exposeFunction('sendSignalToPeer', createSignalDelivery(alice));
    const connected = Promise.all([
        alice.evaluateHandle(exchangePeerMessages),
        bob.evaluateHandle(exchangePeerMessages)
    ]);
    await alice.evaluate(sendPeerOffer);
    const [aliceConnected, bobConnected] = await connected;
    return {
        relay,
        endpoints,
        alice: aliceConnected,
        bob: bobConnected,
        close: async () => {
            await Promise.all(contexts.map((context) => context.close()));
            endpoints.close();
            await relay.close();
        }
    };
}

/** Hands each signal to the receiving page, one at a time and in the order the other page sent them. */
function createSignalDelivery(receiver: JSHandle<ConnectingPeer>): (signal: PeerSignal) => Promise<void> {
    let lastDelivery = Promise.resolve();
    return (signal) => {
        lastDelivery = lastDelivery.then(() => receiver.evaluate(applyPeerSignal, signal));
        return lastDelivery;
    };
}

/** The pair the peer connection's transport has settled on, or none while its statistics name none yet. */
export function readSelectedCandidatePair(peer: JSHandle<RelayedPeer>): Promise<SelectedCandidatePair | undefined> {
    return peer.evaluate(async ({ connection }) => {
        const reports = [...(await connection.getStats()).values()];
        const transport = reports.find((report) => report.type === 'transport');
        const pair = reports.find((report) => report.id === transport?.selectedCandidatePairId);
        const local = reports.find((report) => report.id === pair?.localCandidateId);
        const remote = reports.find((report) => report.id === pair?.remoteCandidateId);
        return local === undefined || remote === undefined
            ? undefined
            : { localPort: local.port, remoteAddress: remote.address, remotePort: remote.port };
    });
}

/** The elapsed time of one message on the reliable channel and the peer's answer to it, on the page's clock. */
export function measurePeerRoundTripMs(peer: JSHandle<RelayedPeer>): Promise<number> {
    return peer.evaluate(async ({ ask }) => {
        const startedAtMs = performance.now();
        await ask();
        return performance.now() - startedAtMs;
    });
}

/**
 * Sends the numbers below `count` on one channel and answers what the peer then holds. The question follows the
 * last number onto the path. A relay that adds no jitter keeps a path's order, so every number that was not lost is
 * in the receipt; under jitter the question may overtake numbers, which are then missing from it.
 */
export function sendPeerNumbers(
    peer: JSHandle<RelayedPeer>,
    lane: keyof PeerChannels,
    count: number
): Promise<PeerReceipt> {
    return peer.evaluate(async (sender, sent) => {
        const channel = sender[sent.lane];
        const waitOneMs = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 1));
        for (let number = 0; number < sent.count; number += 1) {
            channel.send(String(number));
            // A few each turn, so that they leave in many packets, as a stream of messages would.
            if (number % 5 === 4) {
                await waitOneMs();
            }
        }
        while (channel.bufferedAmount > 0) {
            await waitOneMs();
        }
        return sender.ask();
    }, { lane, count });
}

/** Sends `totalBytes` on the reliable channel in one turn and waits for the receiver's receipt of them. */
export function sendPeerBulk(peer: JSHandle<RelayedPeer>, totalBytes: number): Promise<PeerBulkOutcome> {
    return peer.evaluate(async ({ reliable, ask }, bulk) => {
        const chunk = new Uint8Array(bulk.chunkBytes).map((_byte, index) => index % bulk.byteModulus);
        const startedAtMs = performance.now();
        for (let sentBytes = 0; sentBytes < bulk.totalBytes; sentBytes += chunk.length) {
            reliable.send(chunk);
        }
        const peakBufferedAmount = reliable.bufferedAmount;
        const receipt = await ask();
        return { peakBufferedAmount, deliveredAfterMs: performance.now() - startedAtMs, receipt };
    }, { totalBytes, chunkBytes: PEER_BULK_CHUNK_BYTES, byteModulus: PEER_BULK_BYTE_MODULUS });
}

/** What the page's reliable channel still holds of what it was given to send. */
export function readPeerBufferedAmount(peer: JSHandle<RelayedPeer>): Promise<number> {
    return peer.evaluate(({ reliable }) => reliable.bufferedAmount);
}

/** Serialized by Playwright into a page of the pair, as every function below; none can use anything imported. */
function startConnectingPeer(isOfferer: boolean): ConnectingPeer {
    const connection = new RTCPeerConnection();
    const channels: Partial<Record<string, RTCDataChannel>> = {};
    const opened = new Promise<PeerChannels>((resolve) => {
        const adopt = (channel: RTCDataChannel): void => {
            channel.binaryType = 'arraybuffer';
            channels[channel.label] = channel;
            channel.addEventListener('open', () => {
                const { reliable, unreliable } = channels;
                if (reliable?.readyState === 'open' && unreliable?.readyState === 'open') {
                    resolve({ reliable, unreliable });
                }
            });
        };
        connection.addEventListener('datachannel', (event) => adopt(event.channel));
        if (isOfferer) {
            adopt(connection.createDataChannel('reliable'));
            adopt(connection.createDataChannel('unreliable', { ordered: false, maxRetransmits: 0 }));
        }
    });
    const peer: ConnectingPeer = { connection, opened, sendsCandidates: !isOfferer };
    connection.addEventListener('icecandidate', (event) => {
        if (event.candidate !== null && peer.sendsCandidates) {
            void window.sendSignalToPeer?.({ candidate: event.candidate.toJSON() });
        }
    });
    return peer;
}

async function sendPeerOffer(peer: ConnectingPeer): Promise<void> {
    const { connection } = peer;
    const gatheredFirstCandidate = new Promise((resolve) => {
        connection.addEventListener('icecandidate', resolve, { once: true });
    });
    await connection.setLocalDescription();
    await gatheredFirstCandidate;
    peer.sendsCandidates = true;
    if (connection.localDescription !== null) {
        await window.sendSignalToPeer?.({ description: connection.localDescription.toJSON() });
    }
}

async function applyPeerSignal({ connection }: ConnectingPeer, signal: PeerSignal): Promise<void> {
    if ('candidate' in signal) {
        await connection.addIceCandidate(signal.candidate);
        return;
    }
    await connection.setRemoteDescription(signal.description);
    if (signal.description.type === 'offer') {
        await connection.setLocalDescription();
        if (connection.localDescription !== null) {
            await window.sendSignalToPeer?.({ description: connection.localDescription.toJSON() });
        }
    }
}

/** Counts what arrives on each channel and answers each ask with the receipt since the one before. */
async function exchangePeerMessages(peer: ConnectingPeer): Promise<RelayedPeer> {
    const { reliable, unreliable } = await peer.opened;
    const createReceipt = (): PeerReceipt => ({
        unreliableNumbers: [],
        reliableNumbers: [],
        bulkBytes: 0,
        bulkByteSum: 0
    });
    let received = createReceipt();
    // The reliable channel is ordered, so the answers come back in the order of the asks.
    const answerWaiters: ((receipt: PeerReceipt) => void)[] = [];
    unreliable.addEventListener('message', (event) => received.unreliableNumbers.push(Number(event.data)));
    reliable.addEventListener('message', ({ data }) => {
        if (typeof data !== 'string') {
            received.bulkBytes += data.byteLength;
            received.bulkByteSum += new Uint8Array(data).reduce((sum, byte) => sum + byte, 0);
        }
        else if (data === 'ask') {
            reliable.send(JSON.stringify(received));
            received = createReceipt();
        }
        else if (data.startsWith('{')) {
            answerWaiters.shift()?.(JSON.parse(data));
        }
        else {
            received.reliableNumbers.push(Number(data));
        }
    });
    return {
        connection: peer.connection,
        reliable,
        unreliable,
        ask: () =>
            new Promise((resolve) => {
                answerWaiters.push(resolve);
                reliable.send('ask');
            })
    };
}
