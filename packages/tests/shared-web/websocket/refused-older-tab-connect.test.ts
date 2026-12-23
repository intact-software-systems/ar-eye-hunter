import {
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { resolveBrowserALCheckpointStores } from '@shared-web/browser/al-runtime/browser-al-checkpoint-stores.ts';
import { toBrowserSessionALInboundRuntimeStoreId } from '@shared-web/browser/al-runtime/browser-al-runtime-identity.ts';
import {
    configureBrowserALRuntimeStores,
    createBrowserALVolatileInboundRuntimeStores,
    createBrowserALVolatileOutboundStores,
    resolveBrowserSessionALInboundRuntimeStores
} from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import { defaultStateScope } from '@shared-web/browser/api/state-http-path.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import { createBrowserWebSocketQueueBox } from '@shared-web/browser/websocket/create-browser-web-socket-queue-box.ts';
import { ALRuntimeStorage } from '@shared/alm/storage/al-runtime-storage.ts';
import { createPassThroughALStorageEventSink } from '@shared/alm/storage/al-storage-event.ts';
import { ALWAYS_OWNED_AL_DURABLE_WORK } from '@shared/alm/work/al-durable-work-ownership.ts';
import { configureAuthSessionStorage, resetAuthSessionStorage, writeSession } from '@shared/api/auth.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import type WsQueueBoxClientService from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import '../../setup-browser-indexeddb.ts';

import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { createDefaultOrderedTrackRate } from '../default-ordered-track-rate.ts';
import { createDefaultVolatileSessionBudget } from '../default-volatile-session-budget.ts';

const SESSION_ID = 'session-of-two-tabs';
const CLIENT_ID = 'client-of-two-tabs';
/** Past the whole reconnect budget: 12 attempts from 0.5 s up to 20 s apart. */
const RECONNECT_BUDGET_MS = 5 * 60_000;

/** The ends of one session's sockets as each page's `WebSocket` reports them. */
type UpgradeAnswer = 'opened' | 'refused';

/**
 * The server's rule for one session's sockets, at the page's `WebSocket` port: tickets are numbered as they are
 * issued, a connect whose ticket is not newer than the current connection's is refused, and an accepted one closes
 * the socket it replaces. A page is not told the refusal's 409: Chromium reports `error`, then close 1006 without
 * a reason.
 */
class SessionSocketServer {
    readonly answers: UpgradeAnswer[] = [];
    issuedTickets = 0;
    private current: { readonly ticket: number; readonly socket: TestWebSocket; } | undefined;

    issueTicketUrl(): string {
        this.issuedTickets += 1;
        return `ws://test?ticket=${this.issuedTickets}`;
    }

    answerUpgrade(socket: TestWebSocket): void {
        const ticket = Number(new URL(socket.url).searchParams.get('ticket'));
        if (ticket <= (this.current?.ticket ?? 0)) {
            this.answers.push('refused');
            socket.dispatchEvent(new Event('error'));
            socket.disconnect(1006, '');
            return;
        }
        const replaced = this.current?.socket;
        this.current = { ticket, socket };
        this.answers.push('opened');
        socket.open();
        if (replaced?.readyState === TestWebSocket.OPEN) {
            replaced.disconnect(1000, 'connection-replaced');
        }
    }

    loseCurrentConnection(): void {
        this.current?.socket.disconnect(1006, '');
    }
}

interface HeldTicket {
    readonly promise: Promise<void>;
    readonly resolve: () => void;
}

/** One tab: its ticket is issued when it asks, and reaches it once `heldTicket`, if it set one, resolves. */
class SessionTab {
    heldTicket: HeldTicket | undefined;
    private readonly server: SessionSocketServer;

    constructor(server: SessionSocketServer) {
        this.server = server;
    }

    async connect(): Promise<WsQueueBoxClientService> {
        const socket = new JsonWebSocketClient(async () => {
            const url = this.server.issueTicketUrl();
            await this.heldTicket?.promise;
            return url;
        }, createPassThroughTransportFaultPort());
        const qboxEngine = new InboxOutboxEngine();
        onTestFinished(() => qboxEngine.stop());
        const budget = createDefaultVolatileSessionBudget();
        const clocks = { nowMs: Date.now, workNowMs: Date.now };
        const service = await createBrowserWebSocketQueueBox({
            onOrderingSkip: () => {},
            nowEpochMs: Date.now,
            workNowEpochMs: Date.now,
            durableWorkOwnership: ALWAYS_OWNED_AL_DURABLE_WORK,
            qosProvider: {},
            submissionReadinessFaultPort: toRallarDiagnosticsPorts(undefined).submissionReadinessFaultPort,
            outboundSettlements: () => {},
            newConnectionRequestId: () => crypto.randomUUID(),
            qboxEngine,
            socket,
            ownWsConnectionGeneration: { readKnown: () => `ws-generation-${SESSION_ID}` },
            clientData: { clientId: CLIENT_ID, sessionId: SESSION_ID, isOnline: true },
            serverPeerId: 'server',
            inboundStores: resolveBrowserSessionALInboundRuntimeStores(SESSION_ID),
            inboundVolatileStores: createBrowserALVolatileInboundRuntimeStores(
                toBrowserSessionALInboundRuntimeStoreId(SESSION_ID),
                budget,
                { storage: createPassThroughALStorageEventSink(), ...clocks }
            ),
            outboundVolatileStores: createBrowserALVolatileOutboundStores(SESSION_ID, budget, clocks).wsClient,
            orderedTrackRate: createDefaultOrderedTrackRate(),
            checkpointStores: resolveBrowserALCheckpointStores(SESSION_ID, ALWAYS_OWNED_AL_DURABLE_WORK).wsClient,
            connectTimeoutMs: 10_000
        });
        onTestFinished(() => service.close(1000, 'test-finished'));
        return service;
    }
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const runtimeStorage = new ALRuntimeStorage();
    configureAuthSessionStorage('memory');
    writeSession({
        clientId: CLIENT_ID,
        username: CLIENT_ID,
        sessionId: SESSION_ID,
        accessToken: 'token',
        expiresAtEpochMs: Date.now() + 24 * 60 * 60_000
    });
    onTestFinished(async () => {
        await runtimeStorage.close();
        vi.clearAllTimers();
        vi.useRealTimers();
        vi.unstubAllGlobals();
        resetAuthSessionStorage();
        TestWebSocket.instances.length = 0;
    });
    configureBrowserALRuntimeStores(SESSION_ID, {
        runtimeStorage,
        scope: defaultStateScope(),
        diagnosticsPorts: toRallarDiagnosticsPorts(undefined)
    });
});

describe('two tabs of one session, when the tab that took its ticket first connects last', () => {
    it('rejects a first connect the server refuses, asks for no second ticket, and leaves the other tab connected', async () => {
        const server = startSessionSocketServer();
        const older = new SessionTab(server);
        older.heldTicket = Promise.withResolvers<void>();
        const olderConnect = older.connect();
        const refused = expect(olderConnect).rejects.toThrow('WebSocket error. Type: error');
        await vi.advanceTimersByTimeAsync(0);
        const newerService = await connectAtOnce(new SessionTab(server));

        older.heldTicket.resolve();
        await refused;
        await vi.advanceTimersByTimeAsync(RECONNECT_BUDGET_MS);

        expect(server.answers).toEqual(['opened', 'refused']);
        expect(server.issuedTickets).toBe(2);
        expect(newerService.readHealth()).toMatchObject({ isOpen: true, replaced: false });
    });

    it('retries a refused reconnect with one new ticket, takes the connection from the other tab, and neither tab takes it again', async () => {
        const server = startSessionSocketServer();
        const older = new SessionTab(server);
        const olderService = await connectAtOnce(older);
        older.heldTicket = Promise.withResolvers<void>();
        server.loseCurrentConnection();
        await vi.advanceTimersByTimeAsync(0);
        const newerService = await connectAtOnce(new SessionTab(server));

        older.heldTicket.resolve();
        await vi.advanceTimersByTimeAsync(0);
        expect(server.answers).toEqual(['opened', 'opened', 'refused']);
        expect(olderService.readHealth()).toMatchObject({ isOpen: false, reconnecting: true });
        expect(newerService.readHealth()).toMatchObject({ isOpen: true, replaced: false });

        await vi.advanceTimersByTimeAsync(RECONNECT_BUDGET_MS);

        expect(server.answers).toEqual(['opened', 'opened', 'refused', 'opened']);
        expect(server.issuedTickets).toBe(4);
        expect(olderService.readHealth()).toMatchObject({ isOpen: true, reconnecting: false, replaced: false });
        expect(newerService.readHealth()).toMatchObject({ isOpen: false, reconnectEnabled: false, replaced: true });
    });
});

async function connectAtOnce(tab: SessionTab): Promise<WsQueueBoxClientService> {
    const connecting = tab.connect();
    await vi.advanceTimersByTimeAsync(0);
    return await connecting;
}

/** Every page `WebSocket` made from here on is answered by the returned server, after the page has added its listeners. */
function startSessionSocketServer(): SessionSocketServer {
    const server = new SessionSocketServer();
    class AnsweredWebSocket extends TestWebSocket {
        constructor(url: string) {
            super(url);
            queueMicrotask(() => server.answerUpgrade(this));
        }
    }
    vi.stubGlobal('WebSocket', AnsweredWebSocket);
    return server;
}
