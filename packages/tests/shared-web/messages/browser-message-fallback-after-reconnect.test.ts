import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDurabilityAlgo } from '@shared/al-contracts/al-policy.ts';
import { CONNECTION_REPLACED_CLOSE } from '@shared/websocket/is-connection-replaced-close.ts';
import type { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { endTabSession } from '../session/end-page-tab-session.ts';
import {
    createRallarTestFacade,
    getRallarFacadeMocks,
    resetRallarFacadeTestRuntime
} from './rallar-facade-test-runtime.ts';
// After the facade runtime: its mocks must be registered before these load the modules they replace.
import { browserTabSession } from '@shared-web/browser/session/browser-tab-session.ts';
import { createRoomCommand, toCompleteReceipt, toNotReady } from './browser-message-resumed-hand-over-fixture.ts';
import { toQueuedMessageAdmission } from './browser-message-sender-fixture.ts';

const TTL_MS = 30_000;
const ROOM_REF = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };

const mocks = getRallarFacadeMocks();

beforeEach(() => {
    vi.useFakeTimers();
    resetRallarFacadeTestRuntime();
});
afterEach(() => {
    vi.useRealTimers();
});

describe('an RTC send with a WS fallback that a reload resumed', () => {
    it('goes to WS once when the connection ended and the page connected again before that', async () => {
        const page = createPage([createRoomCommand()]);
        await page.connect();
        await page.loseConnection();
        await page.connect();

        await page.settleNotReadyThrice(page.resumedMsgId());
        await page.settleNotReadyThrice(page.resumedMsgId());

        expect(page.wsMsgIds).toEqual([page.resumedMsgId()]);
    });
});

describe('an RTC send with a WS fallback of this page whose connection ended', () => {
    it('goes to WS once after the reconnect and its handle reads the receipt', async () => {
        const page = createPage();
        const handle = await page.send('local-outbox');
        await page.loseConnection();
        await page.connect();

        await page.settleNotReadyThrice(handle.msgId);
        expect(page.wsMsgIds).toEqual([handle.msgId]);
        expect(handle.lifecycle().evidence.carrierFallback).toMatchObject({ to: 'ws', reason: 'not-ready' });
        mocks.deliverySettlements!.ws(toCompleteReceipt(handle.msgId, 'ws'));

        expect(handle.lifecycle().state).toBe('acknowledged');
    });

    it('goes to WS once after two connections ended one after the other', async () => {
        const page = createPage();
        const handle = await page.send('local-outbox');
        await page.loseConnection();
        await page.connect();
        await page.loseConnection();
        await page.connect();

        await page.settleNotReadyThrice(handle.msgId);

        expect(page.wsMsgIds).toEqual([handle.msgId]);
    });

    it('counts the attempts of both connections as one run', async () => {
        const page = createPage();
        const handle = await page.send('local-outbox');
        mocks.deliverySettlements!.rtc(toNotReady(handle.msgId, 'send-a'));
        mocks.deliverySettlements!.rtc(toNotReady(handle.msgId, 'send-b'));
        await page.loseConnection();
        await page.connect();
        expect(page.wsMsgIds).toEqual([]);

        mocks.deliverySettlements!.rtc(toNotReady(handle.msgId, 'send-c'));
        await vi.advanceTimersByTimeAsync(0);

        expect(page.wsMsgIds).toEqual([handle.msgId]);
    });

    it('goes to nobody again when it was kept in the page\'s memory alone, and reads expired at its deadline', async () => {
        const page = createPage();
        const handle = await page.send('volatile');
        await page.loseConnection();
        await page.connect();

        await vi.advanceTimersByTimeAsync(TTL_MS);

        expect(page.wsMsgIds).toEqual([]);
        expect(handle.lifecycle().state).toBe('expired');
    });

    it('does not go to WS once its receipt came', async () => {
        const page = createPage();
        const handle = await page.send('local-outbox');
        await page.loseConnection();
        await page.connect();
        mocks.deliverySettlements!.rtc(toCompleteReceipt(handle.msgId, 'rtc'));

        await page.settleNotReadyThrice(handle.msgId);

        expect(handle.lifecycle().state).toBe('acknowledged');
        expect(page.wsMsgIds).toEqual([]);
    });

    it('does not go to WS past its deadline, also inside the receipt grace', async () => {
        const page = createPage();
        const handle = await page.send('local-outbox');
        await page.loseConnection();
        await page.connect();
        await vi.advanceTimersByTimeAsync(TTL_MS + 1_000);
        expect(handle.lifecycle().state).toBe('queued');

        await page.settleNotReadyThrice(handle.msgId);

        expect(page.wsMsgIds).toEqual([]);
    });

    it.each(['replaceConnection', 'changeSession'] as const)('does not go to WS once its handle ended by %s', async (end) => {
        const page = createPage();
        const handle = await page.send('local-outbox');
        await page[end]();
        await page.connect();
        expect(handle.lifecycle().state).toBe('unobservable');

        await page.settleNotReadyThrice(handle.msgId);

        expect(page.wsMsgIds).toEqual([]);
    });
});

describe('ordered RTC sends with a WS fallback whose connection ended', () => {
    it('go to WS once each and in order after the reconnect', async () => {
        const page = createPage();
        const first = await page.send('local-outbox', 'track');
        const second = await page.send('local-outbox', 'track');
        await page.loseConnection();
        await page.connect();

        await page.settleNotReadyThrice(second.msgId);

        expect(page.wsMsgIds).toEqual([first.msgId, second.msgId]);
    });

    it.each(['while the page is away', 'once the page is back'])(
        'goes to WS after the reconnect when its hand-over waited for its track, which came free %s',
        async (free) => {
            const page = createPage();
            const first = await page.send('local-outbox', 'track');
            const release = page.holdRtcAdmissions();
            // Its admission holds the track.
            await page.send('local-outbox', 'track');
            await page.settleNotReadyThrice(first.msgId);
            await page.loseConnection();
            if (free === 'while the page is away') {
                release();
                await vi.advanceTimersByTimeAsync(0);
            }
            await page.connect();
            release();
            await vi.advanceTimersByTimeAsync(0);

            expect(page.wsMsgIds).toEqual([first.msgId]);
            mocks.deliverySettlements!.ws(toCompleteReceipt(first.msgId, 'ws'));
            expect(first.lifecycle().state).toBe('acknowledged');
        }
    );

    it('stays on RTC and says nothing of WS when a WS send of its track goes first on the new connection', async () => {
        const page = createPage();
        const first = await page.send('local-outbox', 'track');
        await page.loseConnection();
        page.holdListing();
        await page.connect();

        const second = await page.sendWs('track');
        await vi.advanceTimersByTimeAsync(0);
        mocks.deliverySettlements!.rtc(toCompleteReceipt(first.msgId, 'rtc'));

        expect(page.wsMsgIds).toEqual([second.msgId]);
        expect(first.lifecycle().evidence.carrierFallback).toBeUndefined();
        expect(first.lifecycle().state).toBe('acknowledged');
    });

    it('goes to nobody over WS when its RTC receipt comes while its hand-over waits for its track', async () => {
        const page = createPage();
        await page.connect();
        const first = await page.send('local-outbox', 'track');
        const release = page.holdRtcAdmissions();
        await page.send('local-outbox', 'track');
        await page.settleNotReadyThrice(first.msgId);

        mocks.deliverySettlements!.rtc(toCompleteReceipt(first.msgId, 'rtc'));
        release();
        await vi.advanceTimersByTimeAsync(0);

        expect(first.lifecycle().state).toBe('acknowledged');
        expect(page.wsMsgIds).toEqual([]);
    });

    it('goes to WS all the same when a peer refuses it over RTC while its hand-over waits for its track', async () => {
        const page = createPage();
        await page.connect();
        const first = await page.send('local-outbox', 'track');
        const release = page.holdRtcAdmissions();
        await page.send('local-outbox', 'track');
        await page.settleNotReadyThrice(first.msgId);

        mocks.deliverySettlements!.rtc({
            kind: 'relay-rejected',
            msgId: first.msgId,
            traceId: 'trace-relay-rejected',
            carrier: 'rtc',
            atMs: Date.now(),
            relayRejection: { relay: 'peer', peerId: 'peer-1', reason: 'resync-required' },
            detail: 'A peer refused the message: resync-required.'
        });
        release();
        await vi.advanceTimersByTimeAsync(0);
        mocks.deliverySettlements!.ws(toCompleteReceipt(first.msgId, 'ws'));

        expect(page.wsMsgIds).toEqual([first.msgId]);
        expect(first.lifecycle().state).toBe('acknowledged');
    });

    it('reads the RTC receipt when a WS send of its track went before the hand-over it still waited for', async () => {
        const page = createPage();
        const first = await page.send('local-outbox', 'track');
        const release = page.holdRtcAdmissions();
        await page.send('local-outbox', 'track');
        await page.settleNotReadyThrice(first.msgId);
        await page.loseConnection();
        release();
        page.holdListing();
        await page.connect();

        const later = await page.sendWs('track');
        mocks.deliverySettlements!.rtc(toCompleteReceipt(first.msgId, 'rtc'));

        expect(page.wsMsgIds).toEqual([later.msgId]);
        expect(first.lifecycle().evidence.carrierFallback).toBeUndefined();
        expect(first.lifecycle().state).toBe('acknowledged');
    });
});

interface Page {
    /** Every WS admission's msgId, in order. */
    readonly wsMsgIds: readonly string[];
    resumedMsgId(): string;
    connect(): Promise<void>;
    loseConnection(): Promise<void>;
    /** Another tab of the session takes the connection over. */
    replaceConnection(): Promise<void>;
    /** The connection ends and the page signs in as another session. */
    changeSession(): Promise<void>;
    send(durability: ALDurabilityAlgo, orderingKey?: string): Promise<RallarMessageHandle>;
    sendWs(orderingKey: string): Promise<RallarMessageHandle>;
    settleNotReadyThrice(msgId: string): Promise<void>;
    /** Holds every RTC admission given from now until the returned release runs. */
    holdRtcAdmissions(): () => void;
    /** Each connect from now on lists no resumed send, as while its storage is still read. */
    holdListing(): void;
}

/**
 * A page of the product facade whose RTC owner keeps its stored sends across connections: each connect gets an owner of
 * its own that lists the sends still stored, a disposed owner ends none, and one handed over is stored no more.
 */
function createPage(resumed: readonly ALMessage[] = []): Page {
    const stored = new Map(resumed.map((message) => [message.id.msgId, message]));
    const wsMsgIds: string[] = [];
    const facade = createRallarTestFacade();
    let seq = 0;
    let admissionHold = Promise.resolve();
    let lists = true;
    let replaced = false;
    let sessionId = 'session-1';
    let socketCallbacks: Parameters<JsonWebSocketClient['onWebsocketCallbacksDo']>[1][] = [];

    const openConnection = (): void => {
        let disposed = false;
        replaced = false;
        socketCallbacks = [];
        const admitOnWs = async (message: ALMessage) => {
            wsMsgIds.push(message.id.msgId);
            return toQueuedMessageAdmission(message);
        };
        const socket: Partial<JsonWebSocketClient> = {
            close: vi.fn(),
            onWebsocketCallbacksDo: (_id, callbacks) => {
                socketCallbacks.push(callbacks);
                return socket as JsonWebSocketClient;
            },
            removeWebsocketCallbackById: () => true
        };
        mocks.apiMiddleware = createDefaultApiMiddlewareTestDouble({
            // A sign-in that outlives every test here: its end would release the handles.
            session: { sessionId, expiresAtEpochMs: Date.now() + 3_600_000 },
            middleware: {
                rtcRxStreamer: {
                    enqueueOutboxIfAbsent: async (message) => {
                        await admissionHold;
                        const durable = message.qos?.durability?.algo !== 'volatile';
                        const admitted = message.ordering === undefined
                            ? message
                            : { ...message, ordering: { ...message.ordering, seq: ++seq } };
                        if (durable) {
                            stored.set(message.id.msgId, admitted);
                        }
                        return {
                            ...toQueuedMessageAdmission(admitted),
                            verdict: { kind: 'admitted', durable, queuedAttempts: 1 }
                        };
                    },
                    watchResumedFallbacks: async (watch) => {
                        if (lists) {
                            watch([...stored.values()]);
                        }
                    },
                    handOverOutbox: async (msgId) => {
                        if (!disposed) {
                            stored.delete(msgId);
                        }
                    },
                    dispose: async () => {
                        disposed = true;
                    }
                },
                webSocketQueueBox: {
                    readHealth: () => ({
                        sessionId,
                        url: 'ws://localhost/ws',
                        readyState: 'open',
                        isOpen: true,
                        reconnecting: false,
                        reconnectEnabled: true,
                        reconnectAttempts: 0,
                        maxReconnectAttempts: 12,
                        reconnectExhausted: false,
                        replaced
                    }),
                    enqueueOutboxIfAbsent: admitOnWs,
                    enqueueHandedOverIfAbsent: admitOnWs,
                    socket: socket as JsonWebSocketClient
                }
            }
        });
    };
    openConnection();

    const channel = (durability: ALDurabilityAlgo) =>
        facade.messages.room<{ readonly order: number; }>({
            topicId: 'app.order',
            typeId: 'app.order.v1',
            purpose: 'command',
            access: 'members',
            durability
        });
    const settleSend = async (sending: Promise<RallarMessageHandle>): Promise<RallarMessageHandle> => {
        const handle = await sending;
        await vi.advanceTimersByTimeAsync(0);
        return handle;
    };
    const page: Page = {
        wsMsgIds,
        resumedMsgId: () => resumed[0]!.id.msgId,
        connect: async () => {
            openConnection();
            await facade.connect();
            await vi.advanceTimersByTimeAsync(0);
        },
        loseConnection: async () => {
            await mocks.serverClock!.close(new Error('No good clock answer over the open socket in time.'));
            await vi.advanceTimersByTimeAsync(1_000);
        },
        changeSession: async () => {
            await page.loseConnection();
            await endTabSession(browserTabSession);
            sessionId = 'session-2';
        },
        replaceConnection: async () => {
            replaced = true;
            socketCallbacks.forEach((callbacks) => callbacks.onClose?.(new CloseEvent('close', CONNECTION_REPLACED_CLOSE)));
            await vi.advanceTimersByTimeAsync(0);
        },
        send: async (durability, orderingKey) =>
            await settleSend(
                channel(durability).send({ order: 1 }, {
                    roomRef: ROOM_REF,
                    strategy: 'rtc-with-ws-fallback',
                    ttlMs: TTL_MS,
                    ...(orderingKey === undefined ? {} : { orderingKey })
                })
            ),
        sendWs: async (orderingKey) =>
            await settleSend(channel('local-outbox').send({ order: 1 }, { roomRef: ROOM_REF, strategy: 'ws', ttlMs: TTL_MS, orderingKey })),
        settleNotReadyThrice: async (msgId) => {
            for (const attemptId of ['send-a', 'send-b', 'send-c']) {
                mocks.deliverySettlements!.rtc(toNotReady(msgId, attemptId));
            }
            await vi.advanceTimersByTimeAsync(0);
        },
        holdRtcAdmissions: () => {
            const hold = Promise.withResolvers<void>();
            admissionHold = hold.promise;
            return () => hold.resolve();
        },
        holdListing: () => {
            lists = false;
        }
    };
    return page;
}
