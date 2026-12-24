import type { JSHandle, Page } from '@playwright/test';

import { NetworkImpairmentStreamRelay } from '../../../../packages/shared-test/network-impairment/network-impairment-stream-relay.ts';
import type { NetworkImpairment } from '../../../../packages/shared-test/network-impairment/network-impairment.ts';
import { startWebSocketEchoServer } from './start-web-socket-echo-server.ts';

/** A page's open WebSocket to an echo server, with a stream relay between them. */
export interface RelayedEchoSocket {
    readonly relay: NetworkImpairmentStreamRelay;
    readonly socket: JSHandle<WebSocket>;
    close(): Promise<void>;
}

/** How a page fills its WebSocket: chunk after chunk until the socket takes no more. */
export interface EchoFillInput {
    readonly chunkBytes: number;
    /**
     * The fill ends once this many polls in a row, 10 ms or more apart, read a `bufferedAmount` above zero: the
     * buffers below the page are full. Polls are counted and not time, so a page that was paused has seen nothing.
     */
    readonly settledPolls: number;
    /** The fill ends here whatever the socket still takes, on a machine whose buffers hold this much. */
    readonly maxBytes: number;
}

/** What a page sent to fill its socket; the echo of it is checked in the page as it arrives. */
export interface EchoFill {
    readonly sentBytes: number;
    /** The page's `WebSocket.bufferedAmount` when the fill ended. */
    readonly bufferedAmount: number;
    /** Settles once every sent chunk has come back. */
    readonly echoed: Promise<EchoFillEcho>;
}

export interface EchoFillEcho {
    readonly echoedBytes: number;
    /** Whether every echoed message is the chunk that was sent at its place, byte for byte. */
    readonly echoedIntact: boolean;
}

const LOOPBACK_ADDRESS = '127.0.0.1';

/**
 * Starts the echo server and a relay in front of it, loads the server's empty page through the relay, so that
 * the relay is the page's origin, and opens the page's WebSocket to the relay's port.
 */
export async function openRelayedEchoSocket(page: Page, impairment: NetworkImpairment): Promise<RelayedEchoSocket> {
    const server = await startWebSocketEchoServer();
    const opened = await NetworkImpairmentStreamRelay.openDefault({
        impairment,
        route: {
            listenHost: LOOPBACK_ADDRESS,
            listenPort: 0,
            upstreamHost: LOOPBACK_ADDRESS,
            upstreamPort: server.port
        }
    });
    const relay = opened.fold(
        (failure) => {
            throw new Error(`The stream relay did not open: ${JSON.stringify(failure)}`);
        },
        (listening) => listening
    );
    await page.goto(`http://${LOOPBACK_ADDRESS}:${relay.getListenPort()}/`);
    const socket = await page.evaluateHandle(async () => {
        const echoSocket = new WebSocket(`ws://${location.host}/echo`);
        echoSocket.binaryType = 'arraybuffer';
        await new Promise((resolve, reject) => {
            echoSocket.addEventListener('open', resolve, { once: true });
            echoSocket.addEventListener('error', reject, { once: true });
        });
        return echoSocket;
    });
    return {
        relay,
        socket,
        close: async () => {
            await relay.close();
            await server.stop();
        }
    };
}

/** The elapsed time of one short message and its echo, on the page's clock. */
export function measureEchoRoundTripMs(socket: JSHandle<WebSocket>): Promise<number> {
    return socket.evaluate(async (echoSocket) => {
        const echoed = new Promise((resolve) => echoSocket.addEventListener('message', resolve, { once: true }));
        const startedAtMs = performance.now();
        echoSocket.send('round trip');
        await echoed;
        return performance.now() - startedAtMs;
    });
}

/**
 * Sends binary chunks, each with bytes of its own, until `settledPolls` polls in a row read a `bufferedAmount`
 * above zero or `maxBytes` were sent. Resolves with a handle to what was sent and to the echo still to come.
 */
export function fillEchoSocket(socket: JSHandle<WebSocket>, fill: EchoFillInput): Promise<JSHandle<EchoFill>> {
    return socket.evaluateHandle(async (echoSocket, { chunkBytes, settledPolls, maxBytes }) => {
        const toChunk = (chunkIndex: number): Uint8Array<ArrayBuffer> =>
            new Uint8Array(chunkBytes).map((_byte, index) => (chunkIndex * 31 + index) % 251);
        let sentChunks = 0;
        let echoedChunks = 0;
        let echoedBytes = 0;
        let echoedIntact = true;
        let filled = false;
        const echoed = new Promise<EchoFillEcho>((resolve) => {
            const resolveOnceEchoed = (): void => {
                if (filled && echoedChunks === sentChunks) {
                    resolve({ echoedBytes, echoedIntact });
                }
            };
            echoSocket.addEventListener('message', (event: MessageEvent<ArrayBuffer>) => {
                const echo = new Uint8Array(event.data);
                const sent = toChunk(echoedChunks);
                echoedIntact &&= echo.length === sent.length && echo.every((byte, index) => byte === sent[index]);
                echoedChunks += 1;
                echoedBytes += echo.length;
                resolveOnceEchoed();
            });
            echoSocket.addEventListener('fill-ended', resolveOnceEchoed);
        });
        let bufferedAmount = echoSocket.bufferedAmount;
        for (let bufferedPolls = 0; bufferedPolls < settledPolls && sentChunks * chunkBytes < maxBytes;) {
            if (bufferedAmount === 0) {
                echoSocket.send(toChunk(sentChunks));
                sentChunks += 1;
            }
            await new Promise((resolve) => setTimeout(resolve, 10));
            bufferedAmount = echoSocket.bufferedAmount;
            bufferedPolls = bufferedAmount === 0 ? 0 : bufferedPolls + 1;
        }
        filled = true;
        echoSocket.dispatchEvent(new Event('fill-ended'));
        return { sentBytes: sentChunks * chunkBytes, bufferedAmount, echoed };
    }, fill);
}
