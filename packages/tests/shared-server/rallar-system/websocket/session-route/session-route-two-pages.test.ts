import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_WS_QUEUE_BOX_CLIENT_RECONNECT_OPTIONS } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';
import { WsClientReconnect } from '@shared/websocket/ws-client-reconnect.ts';

import { TestWebSocket } from '../../../../shared/websocket/test-web-socket.ts';
import { SESSION, TestCluster, TestProcess } from './session-route-test-cluster.ts';

const STEP_MS = 100;

/** Two pages of one session, each with the browser's own socket client and reconnect policy, on two API processes. */
class TwoPages {
    readonly cluster = new TestCluster();
    readonly processes = { a: new TestProcess(this.cluster, 'a'), b: new TestProcess(this.cluster, 'b') };
    /** Each connect that committed, in order: the page, and whether its socket opened. */
    readonly connects: { readonly page: 'a' | 'b'; readonly opened: boolean; }[] = [];
    failingUpgrades = 0;

    openPage(page: 'a' | 'b'): Page {
        return new Page(page);
    }

    /** What the upgrade route does for a page's socket, whose close reaches the page as the network brings it. */
    async upgrade(browserSocket: TestWebSocket): Promise<void> {
        const page = new URL(browserSocket.url).hostname === 'a' ? 'a' : 'b';
        const process = this.processes[page];
        const generationVersion = this.connects.length + 1;
        const fails = page === 'b' && this.failingUpgrades > 0;
        this.connects.push({ page, opened: !fails });
        if (fails) {
            this.failingUpgrades -= 1;
            await process.connectAndFailUpgrade(generationVersion);
            browserSocket.disconnect(1006, '');
            return;
        }
        const serverSocket = await process.connect(generationVersion);
        const connection = process.socketServer.connections.get(SESSION)!;
        const close = serverSocket!.close.bind(serverSocket);
        serverSocket!.close = (code, reason) => {
            close(code, reason);
            queueMicrotask(() => {
                process.socketServer.dispatchConnectionClose(connection, code, reason);
                this.cluster.disconnect(generationVersion);
                browserSocket.disconnect(code!, reason!);
            });
        };
        browserSocket.open();
    }

    async run(seconds: number): Promise<void> {
        for (let elapsedMs = 0; elapsedMs < seconds * 1_000; elapsedMs += STEP_MS) {
            await vi.advanceTimersByTimeAsync(STEP_MS);
            await this.cluster.timers.advance(STEP_MS);
            await this.cluster.deliverAll();
        }
    }
}

class Page {
    readonly socket: JsonWebSocketClient;
    readonly reconnect: WsClientReconnect;

    constructor(page: 'a' | 'b') {
        this.socket = new JsonWebSocketClient(() => Promise.resolve(`ws://${page}`), createPassThroughTransportFaultPort());
        this.reconnect = new WsClientReconnect({
            socket: this.socket,
            sessionId: SESSION,
            reconnect: DEFAULT_WS_QUEUE_BOX_CLIENT_RECONNECT_OPTIONS,
            newConnectionRequestId: undefined
        });
        this.reconnect.enable();
        this.socket.connect().catch(() => undefined);
    }

    get isOpen(): boolean {
        return this.socket.decideSubmissionReadiness('', { decideSubmissionReadiness: () => 'ready' });
    }
}

describe('Two pages of one session', () => {
    let pages: TwoPages;

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        pages = new TwoPages();
        vi.stubGlobal(
            'WebSocket',
            class extends TestWebSocket {
                constructor(url: string) {
                    super(url);
                    if (url.startsWith('ws://a') || url.startsWith('ws://b')) {
                        queueMicrotask(() => void pages.upgrade(this));
                    }
                }
            }
        );
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });

    it('leave the newest one open and the replaced one away', async () => {
        const older = pages.openPage('a');
        await pages.run(1);
        const newer = pages.openPage('b');
        await pages.run(120);

        expect([older.isOpen, newer.isOpen]).toEqual([false, true]);
        expect(older.reconnect.readHealth()).toMatchObject({ replaced: true, reconnecting: false });
        expect(pages.connects).toHaveLength(2);
    });

    it('bring the older one back where the newer one never opened and gave up', async () => {
        const older = pages.openPage('a');
        await pages.run(1);
        pages.failingUpgrades = 1;
        const newer = pages.openPage('b');
        newer.reconnect.disable();
        await pages.run(120);

        expect([older.isOpen, newer.isOpen]).toEqual([true, false]);
        expect(older.reconnect.readHealth().replaced).toBe(false);
        expect(pages.connects.map(({ page }) => page)).toEqual(['a', 'b', 'a']);
    });

    it.each([1, 3, 6])(
        'end with one open where the newer one failed %i times before it opened, one reconnect of the other per failure at most',
        async (failures) => {
            const older = pages.openPage('a');
            await pages.run(1);
            pages.failingUpgrades = failures;
            const newer = pages.openPage('b');
            await pages.run(240);

            expect([older.isOpen, newer.isOpen]).toEqual([false, true]);
            const settledConnects = pages.connects.length;
            expect(settledConnects).toBeLessThanOrEqual(2 * failures + 2);
            await pages.run(240);
            expect(pages.connects).toHaveLength(settledConnects);
        }
    );
});
