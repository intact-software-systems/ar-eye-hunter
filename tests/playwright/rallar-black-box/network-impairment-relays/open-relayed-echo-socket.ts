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

export interface BufferedAmountSample {
    /** Since the send. */
    readonly atMs: number;
    readonly bufferedAmount: number;
}

export interface EchoBulkOutcome {
    /** The page's `WebSocket.bufferedAmount`, read every few milliseconds from the send until it was zero. */
    readonly bufferedSamples: readonly BufferedAmountSample[];
    /** From the send until the whole echo was back at the page. */
    readonly echoedAfterMs: number;
    readonly echoedBytes: number;
    /** Whether every byte of the echo is the byte that was sent at its place. */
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

/** Sends one binary message of `totalBytes` and watches the page's own `bufferedAmount` until the echo is back. */
export function sendEchoBulk(socket: JSHandle<WebSocket>, totalBytes: number): Promise<EchoBulkOutcome> {
    return socket.evaluate(async (echoSocket, byteCount) => {
        const sent = new Uint8Array(byteCount);
        for (let index = 0; index < byteCount; index += 1) {
            sent[index] = index % 251;
        }
        const echoed = new Promise<MessageEvent<ArrayBuffer>>((resolve) => {
            echoSocket.addEventListener('message', resolve, { once: true });
        });
        const bufferedSamples: BufferedAmountSample[] = [];
        const startedAtMs = performance.now();
        echoSocket.send(sent);
        const sampleUntilSent = (): void => {
            bufferedSamples.push({ atMs: performance.now() - startedAtMs, bufferedAmount: echoSocket.bufferedAmount });
            if (echoSocket.bufferedAmount > 0) {
                setTimeout(sampleUntilSent, 5);
            }
        };
        sampleUntilSent();
        const echo = new Uint8Array((await echoed).data);
        return {
            bufferedSamples,
            echoedAfterMs: performance.now() - startedAtMs,
            echoedBytes: echo.length,
            echoedIntact: echo.length === byteCount && echo.every((byte, index) => byte === sent[index])
        };
    }, totalBytes);
}
