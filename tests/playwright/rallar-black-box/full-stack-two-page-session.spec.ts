import { expect, test, type JSHandle, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    expectFullStackApiReady,
    loginThroughUi,
    readFullStackConfig,
    uniqueSuffix
} from './full-stack-helpers.ts';

type PageLabel = 'first' | 'second';
type OwnerLockHolder = PageLabel | 'none' | 'unknown';

interface SocketEvent {
    readonly kind: string;
    readonly atEpochMs: number;
    readonly isOpen: boolean;
    readonly code: number | undefined;
    readonly reason: string | undefined;
}

interface SocketReading {
    readonly isOpen: boolean;
    readonly readyState: string;
    readonly reconnecting: boolean;
    readonly reconnectEnabled: boolean;
    readonly reconnectAttempts: number;
}

interface SettledSend {
    readonly kind: 'settled';
    readonly state: string;
    readonly receiptAlgo: string;
    readonly admittedDurable: boolean | undefined;
    readonly elapsedMs: number;
    readonly attemptOutcomes: readonly string[];
    readonly reason: string | undefined;
}

interface RefusedSend {
    readonly kind: 'refused-at-call';
    readonly message: string;
    readonly elapsedMs: number;
}

type SendReading = SettledSend | RefusedSend;

interface SessionPageProbe {
    readonly sessionId: string;
    readonly roomId: string;
    readonly socketEvents: SocketEvent[];
    readSocket(): SocketReading;
    readOwnerLockHolder(): Promise<OwnerLockHolder>;
    /** A durable send, waited to its acknowledgement or its end. */
    send(marker: string, ttlMs: number): Promise<SendReading>;
    /** A durable send that is admitted and not waited on. */
    leave(marker: string, ttlMs: number): Promise<void>;
    /** The state this page's handle reads for the send it left; undefined before `leave`. */
    readLeftSendState(): string | undefined;
    sendVolatile(marker: string): Promise<void>;
    /** Connects again and enters the room again, as an application does when its user asks. */
    reconnect(): Promise<void>;
    cleanup(): Promise<void>;
}

interface ReceiverProbe {
    readonly received: string[];
    cleanup(): Promise<void>;
}

interface BothPagesReading {
    readonly firstSocket: SocketReading;
    readonly secondSocket: SocketReading;
    readonly ownerLockReadByFirst: OwnerLockHolder;
    readonly ownerLockReadBySecond: OwnerLockHolder;
}

interface TwoPageReadings {
    readonly sameSession: boolean;
    readonly alone: Readonly<{ socket: SocketReading; ownerLock: OwnerLockHolder; send: SendReading; }>;
    readonly afterSecondConnect: BothPagesReading;
    readonly leftSendStateOnFirst: string | undefined;
    readonly sendFromFirst: SendReading;
    readonly sendFromSecond: SendReading;
    readonly settled: BothPagesReading;
    readonly firstSocketEvents: readonly SocketEvent[];
    readonly secondSocketEvents: readonly SocketEvent[];
}

interface AfterSecondClosedReadings {
    readonly socketBeforeReconnect: SocketReading;
    readonly ownerLockBeforeReconnect: OwnerLockHolder;
    readonly socketEventsBeforeReconnect: readonly SocketEvent[];
    readonly ownerLockAfterReconnect: OwnerLockHolder;
    readonly send: SendReading;
}

interface SessionPageProbeInput {
    readonly apiBaseUrl: string;
    readonly moduleUrl: string;
    readonly label: PageLabel;
    readonly roomId: string | undefined;
    readonly roomName: string;
}

interface TwoPages {
    readonly first: JSHandle<SessionPageProbe>;
    readonly second: JSHandle<SessionPageProbe>;
    readonly receiver: JSHandle<ReceiverProbe>;
}

const config = readFullStackConfig();
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const rallarModuleUrl = `/@fs${path.join(repoRoot, 'packages/shared-web/browser/rallar.ts')}`;
const TOPIC_ID = 'app.black-box.two-page-session';
const TYPE_ID = 'app.black-box.two-page-session.note.v1';
const VOLATILE_TYPE_ID = 'app.black-box.two-page-session.volatile-note.v1';
/** Each waited send's own deadline: long enough for a receipt over a healthy socket. */
const SEND_TTL_MS = 15_000;
/** The left send must outlive the hand-over: the new owner sends it once the old owner's lease on its row ends. */
const LEFT_SEND_TTL_MS = 120_000;
const LEFT_SEND_WAIT_MS = 45_000;
/** How long the page may take to write the left send's frame once the send is admitted. */
const LEFT_FRAME_WAIT_MS = 15_000;
/** How long after the second connect the sockets and the lock are read again. */
const SETTLE_MS = 8_000;
const LEFT_MARKER = 'left-by-first-page';
const EXPECTED_MARKERS = [
    'first-page-alone',
    LEFT_MARKER,
    'second-page-durable',
    'second-page-volatile',
    'first-page-after-second-closed'
];

/**
 * Two pages of one session in one browser: the page that connected last holds the session's socket, and the page it
 * replaced ends its connect, so the durable-owner lock is always on the page with the socket (queue item 39 of
 * `plans/active/alm-v1-production-readiness.md`, ruled 2026-12-05). Nothing is mocked. The first page's socket runs
 * through Playwright only so that one frame can be dropped on its way to the server: that frame is the send the
 * first page leaves.
 */
test.describe('full-stack two pages of one session', () => {
    test.skip(!config.enabled, config.skipReason);

    test('keeps the socket and the durable-owner lock on the page that connected last', async ({ browser, page, request }) => {
        test.setTimeout(240_000);
        await expectFullStackApiReady(request, config);

        const suffix = uniqueSuffix();
        const receiverContext = await browser.newContext();
        const probes: JSHandle<{ cleanup(): Promise<void>; }>[] = [];
        try {
            const receiverPage = await receiverContext.newPage();
            const waitForLeftFrameDropped = await dropFramesNaming(page, LEFT_MARKER);
            await loginThroughUi({ page, config, user: config.userA, suffix: `two-page-a-${suffix}` });
            await loginThroughUi({ page: receiverPage, config, user: config.userB, suffix: `two-page-b-${suffix}` });

            const first = await acquireSessionPageProbe(page, toSessionPageProbeInput('first', undefined, suffix));
            probes.push(first);
            const { roomId, sessionId } = await first.evaluate((probe) => ({
                roomId: probe.roomId,
                sessionId: probe.sessionId
            }));
            const receiver = await acquireReceiverProbe(receiverPage, roomId);
            probes.push(receiver);
            const alone = await readFirstPageAlone(first);

            const secondPage = await page.context().newPage();
            await secondPage.goto(page.url());
            await expect(secondPage.locator('.run-header')).toContainText(config.userA.username);
            await first.evaluate(
                async (probe, left) => await probe.leave(left.marker, left.ttlMs),
                { marker: LEFT_MARKER, ttlMs: LEFT_SEND_TTL_MS }
            );
            await waitForLeftFrameDropped();
            const second = await acquireSessionPageProbe(secondPage, toSessionPageProbeInput('second', roomId, suffix));
            probes.push(second);
            const secondConnectedAtMs = Date.now();
            const pages: TwoPages = { first, second, receiver };

            await test.step('the durable-owner lock moves to the second page, the page with the socket', async () => {
                await expectOwnerLockHolder(second, 'second');
                await expectOwnerLockHolder(first, 'second');
            });
            const afterSecondConnect = await readBothPages(first, second);
            const leftSendStateOnFirst = await first.evaluate((probe) => probe.readLeftSendState());
            const sendFromFirst = await sendFromPage(first, 'first-page-beside-second');
            const sendFromSecond = await sendFromPage(second, 'second-page-durable');
            await second.evaluate(async (probe) => await probe.sendVolatile('second-page-volatile'));
            await test.step('the second page sends what the first page left', async () => {
                await expectReceived(receiver, LEFT_MARKER, LEFT_SEND_WAIT_MS);
            });
            await test.step('the second page\'s volatile ws send is received', async () => {
                await expectReceived(receiver, 'second-page-volatile', SEND_TTL_MS);
            });
            await page.waitForTimeout(Math.max(0, SETTLE_MS - (Date.now() - secondConnectedAtMs)));
            const readings: TwoPageReadings = {
                sameSession: sessionId === await second.evaluate((probe) => probe.sessionId),
                alone,
                afterSecondConnect,
                leftSendStateOnFirst,
                sendFromFirst,
                sendFromSecond,
                settled: await readBothPages(first, second),
                firstSocketEvents: await first.evaluate((probe) => [...probe.socketEvents]),
                secondSocketEvents: await second.evaluate((probe) => [...probe.socketEvents])
            };

            await secondPage.close();
            const afterSecondClosed = await readAfterSecondClosed(pages);
            const received = await receiver.evaluate((probe) => [...probe.received]);
            await test.info().attach('two-page-session-readings.json', {
                body: JSON.stringify({ readings, afterSecondClosed, received }, null, 2),
                contentType: 'application/json'
            });

            await expectFirstPageAlone(readings);
            await expectSecondPageOwnsAndFirstIsDisconnected(readings);
            await expectSends(readings);
            await expectFirstPageAfterSecondClosed(afterSecondClosed);
            await test.step('the receiver gets each send once, and nothing from the refused call', () => {
                expect([...received].sort()).toEqual([...EXPECTED_MARKERS].sort());
            });
        }
        finally {
            for (const probe of probes.reverse()) {
                await probe.evaluate(async (held) => await held.cleanup()).catch(() => undefined);
            }
            await receiverContext.close();
        }
    });
});

async function expectFirstPageAlone(readings: TwoPageReadings): Promise<void> {
    await test.step('the second page restores the first page\'s session', () => {
        expect(readings.sameSession).toBe(true);
    });
    await test.step('alone, the first page holds the socket and the durable-owner lock', () => {
        expect(readings.alone.socket.isOpen).toBe(true);
        expect(readings.alone.ownerLock).toBe('first');
    });
    await test.step('alone, the first page\'s durable ws send is acknowledged', () => {
        expect(readings.alone.send).toMatchObject(ACKNOWLEDGED_DURABLE_SEND);
    });
}

async function expectSecondPageOwnsAndFirstIsDisconnected(readings: TwoPageReadings): Promise<void> {
    const afterReplacement = readings.firstSocketEvents.slice(
        readings.firstSocketEvents.findIndex((event) =>
            event.kind === 'close' && event.reason === 'connection-replaced'
        )
    );
    await test.step('the second connect takes the socket, and the first page\'s closes as connection-replaced', () => {
        expect(afterReplacement[0]).toMatchObject({ kind: 'close', code: 1000, reason: 'connection-replaced' });
        expect(readings.afterSecondConnect.firstSocket.isOpen).toBe(false);
        expect(readings.afterSecondConnect.secondSocket.isOpen).toBe(true);
    });
    await test.step('the first page\'s connect ends: it is told disconnected, with the reason connection-replaced', () => {
        expect(afterReplacement.map((event) => event.kind)).toEqual(['close', 'disconnected']);
        expect(afterReplacement[1]).toMatchObject({ reason: 'connection-replaced', isOpen: false });
    });
    await test.step('the first page can no longer hear how the send it left ends: its handle reads unobservable', () => {
        expect(readings.leftSendStateOnFirst).toBe('unobservable');
    });
    await test.step('neither page connects again within 8 s: the lock and the socket stay on the second page', () => {
        expect(readings.settled.firstSocket).toMatchObject({ isOpen: false, reconnecting: false });
        expect(readings.settled.secondSocket.isOpen).toBe(true);
        expect(readings.secondSocketEvents.map((event) => event.kind)).not.toContain('close');
        expect(readings.settled.ownerLockReadByFirst).toBe('second');
        expect(readings.settled.ownerLockReadBySecond).toBe('second');
    });
}

async function expectSends(readings: TwoPageReadings): Promise<void> {
    await test.step('a send from the first page is refused at the call', () => {
        expect(readings.sendFromFirst).toMatchObject({
            kind: 'refused-at-call',
            message: 'Rallar is not connected. Call rallar.connect() first.'
        });
        expect(readings.sendFromFirst.elapsedMs).toBeLessThan(1_000);
    });
    await test.step('the second page\'s durable ws send is acknowledged', () => {
        expect(readings.sendFromSecond).toMatchObject(ACKNOWLEDGED_DURABLE_SEND);
    });
}

async function expectFirstPageAfterSecondClosed(readings: AfterSecondClosedReadings): Promise<void> {
    await test.step('after the second page closes, no page owns the work and the first page stays disconnected', () => {
        expect(readings.ownerLockBeforeReconnect).toBe('none');
        expect(readings.socketBeforeReconnect).toMatchObject({ isOpen: false, reconnecting: false });
        expect(readings.socketEventsBeforeReconnect.at(-1)).toMatchObject({
            kind: 'disconnected',
            reason: 'connection-replaced'
        });
    });
    await test.step('the first page connects again when asked, owns the work, and its durable ws send is acknowledged', () => {
        expect(readings.ownerLockAfterReconnect).toBe('first');
        expect(readings.send).toMatchObject(ACKNOWLEDGED_DURABLE_SEND);
    });
}

const ACKNOWLEDGED_DURABLE_SEND = {
    kind: 'settled',
    state: 'acknowledged',
    receiptAlgo: 'receiver',
    admittedDurable: true
};

/**
 * Routes the page's API socket through Playwright and drops every frame the page writes that names `marker`; all
 * other frames, and the server's close, pass unchanged. The returned wait ends when the first such frame was dropped,
 * and fails with the page's last frames when none is dropped within `LEFT_FRAME_WAIT_MS`.
 */
async function dropFramesNaming(page: Page, marker: string): Promise<() => Promise<void>> {
    const dropped = Promise.withResolvers<void>();
    const recentFrames: string[] = [];
    await page.routeWebSocket((url) => url.host === new URL(config.apiBaseUrl).host, (socket) => {
        const server = socket.connectToServer();
        socket.onMessage((frame) => {
            const text = typeof frame === 'string' ? frame : frame.toString();
            if (text.includes(marker)) {
                dropped.resolve();
                return;
            }
            recentFrames.push(text.slice(0, 300));
            recentFrames.splice(0, Math.max(0, recentFrames.length - 8));
            server.send(frame);
        });
    });
    return async () => {
        const timeout = setTimeout(() => {
            dropped.reject(
                new Error(
                    `No frame naming ${marker} within ${LEFT_FRAME_WAIT_MS} ms; last frames:\n${
                        recentFrames.join('\n')
                    }`
                )
            );
        }, LEFT_FRAME_WAIT_MS);
        try {
            await dropped.promise;
        }
        finally {
            clearTimeout(timeout);
        }
    };
}

async function expectOwnerLockHolder(sessionPage: JSHandle<SessionPageProbe>, holder: OwnerLockHolder): Promise<void> {
    await expect.poll(
        async () => await sessionPage.evaluate(async (probe) => await probe.readOwnerLockHolder()),
        { timeout: 10_000 }
    ).toBe(holder);
}

async function expectReceived(receiver: JSHandle<ReceiverProbe>, marker: string, timeoutMs: number): Promise<void> {
    await expect.poll(
        async () => await receiver.evaluate((probe) => [...probe.received]),
        { timeout: timeoutMs }
    ).toContain(marker);
}

async function readAfterSecondClosed(pages: TwoPages): Promise<AfterSecondClosedReadings> {
    const { first, receiver } = pages;
    await expectOwnerLockHolder(first, 'none');
    const before = {
        socketBeforeReconnect: await first.evaluate((probe) => probe.readSocket()),
        ownerLockBeforeReconnect: await first.evaluate(async (probe) => await probe.readOwnerLockHolder()),
        socketEventsBeforeReconnect: await first.evaluate((probe) => [...probe.socketEvents])
    };
    await first.evaluate(async (probe) => await probe.reconnect());
    await expectOwnerLockHolder(first, 'first');
    const send = await sendFromPage(first, 'first-page-after-second-closed');
    await expectReceived(receiver, 'first-page-after-second-closed', SEND_TTL_MS);
    return {
        ...before,
        ownerLockAfterReconnect: await first.evaluate(async (probe) => await probe.readOwnerLockHolder()),
        send
    };
}

function toSessionPageProbeInput(label: PageLabel, roomId: string | undefined, suffix: string): SessionPageProbeInput {
    return {
        apiBaseUrl: config.apiBaseUrl,
        moduleUrl: rallarModuleUrl,
        label,
        roomId,
        roomName: `Two Page Session ${suffix}`
    };
}

async function readFirstPageAlone(first: JSHandle<SessionPageProbe>): Promise<TwoPageReadings['alone']> {
    return {
        socket: await first.evaluate((probe) => probe.readSocket()),
        ownerLock: await first.evaluate(async (probe) => await probe.readOwnerLockHolder()),
        send: await sendFromPage(first, 'first-page-alone')
    };
}

async function sendFromPage(sessionPage: JSHandle<SessionPageProbe>, marker: string): Promise<SendReading> {
    return await sessionPage.evaluate(
        async (probe, send) => await probe.send(send.marker, send.ttlMs),
        { marker, ttlMs: SEND_TTL_MS }
    );
}

async function readBothPages(
    first: JSHandle<SessionPageProbe>,
    second: JSHandle<SessionPageProbe>
): Promise<BothPagesReading> {
    return {
        firstSocket: await first.evaluate((probe) => probe.readSocket()),
        secondSocket: await second.evaluate((probe) => probe.readSocket()),
        ownerLockReadByFirst: await first.evaluate(async (probe) => await probe.readOwnerLockHolder()),
        ownerLockReadBySecond: await second.evaluate(async (probe) => await probe.readOwnerLockHolder())
    };
}

/**
 * One page of the sender's session, on the real `rallar` object. The page holds a lock named for itself and never
 * releases it, so a read of the origin's locks can say which page holds the session's durable-owner lock without
 * asking for that lock.
 */
async function acquireSessionPageProbe(
    page: Page,
    input: SessionPageProbeInput
): Promise<JSHandle<SessionPageProbe>> {
    return await page.evaluateHandle(
        async ({ apiBaseUrl, moduleUrl, label, roomId, roomName, topicId, typeId, volatileTypeId }) => {
            const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(moduleUrl);
            rallar.configure({ apiBaseUrl });
            rallar.setDefaults({ applicationId: 'ar-eye-hunter', workspaceId: 'default' });

            const pageLockPrefix = 'two-page-session-page:';
            void navigator.locks.request(`${pageLockPrefix}${label}`, () => new Promise<void>(() => {}));

            const socketEvents: SocketEvent[] = [];
            const unsubscribeSocket = rallar.ws.onLifecycle((event) => {
                socketEvents.push({
                    kind: event.kind,
                    atEpochMs: event.atEpochMs,
                    isOpen: event.status.isOpen,
                    code: event.code,
                    reason: event.reason
                });
            });
            const cleanup = async (): Promise<void> => {
                unsubscribeSocket();
                await rallar.disconnect();
            };
            try {
                await rallar.connect({ timeoutMs: 20_000 });
                await rallar.ws.waitForOpen({ timeoutMs: 20_000 });
                const snapshot = roomId === undefined
                    ? await rallar.rooms.create({
                        displayName: roomName,
                        joinMode: 'open',
                        timeoutMs: 20_000,
                        maxAttempts: 3
                    })
                    : await rallar.rooms.join(roomId, { timeoutMs: 20_000, maxAttempts: 3 });
                const session = rallar.session();
                if (!session) {
                    throw new Error('Expected a browser Rallar session.');
                }
                const groupId = snapshot.group.groupId;
                const notes = rallar.messages.room<{ marker: string; }>({
                    roomId: groupId,
                    topicId,
                    typeId,
                    purpose: 'notification',
                    access: 'members',
                    durability: 'local-outbox'
                });
                let leftSend: Awaited<ReturnType<typeof notes.sendWs>> | undefined;
                const volatileNotes = rallar.messages.room<{ marker: string; }>({
                    roomId: groupId,
                    topicId,
                    typeId: volatileTypeId,
                    purpose: 'notification',
                    access: 'members'
                });

                return {
                    sessionId: session.sessionId,
                    roomId: groupId,
                    socketEvents,
                    readSocket: () => {
                        const status = rallar.ws.status();
                        return {
                            isOpen: status.isOpen,
                            readyState: status.readyState,
                            reconnecting: status.reconnecting,
                            reconnectEnabled: status.reconnectEnabled,
                            reconnectAttempts: status.reconnectAttempts
                        };
                    },
                    readOwnerLockHolder: async () => {
                        const held = (await navigator.locks.query()).held ?? [];
                        const owner = held.find((lock) => lock.name?.startsWith('rallar:al-durable-owner:'));
                        if (owner === undefined) {
                            return 'none';
                        }
                        const holder = held.find((lock) =>
                            lock.clientId === owner.clientId && lock.name?.startsWith(pageLockPrefix)
                        );
                        const holderLabel = holder?.name?.slice(pageLockPrefix.length);
                        return holderLabel === 'first' || holderLabel === 'second' ? holderLabel : 'unknown';
                    },
                    send: async (marker, ttlMs) => {
                        const startedAtMs = Date.now();
                        try {
                            const handle = await notes.sendWs({ marker }, { ttlMs });
                            const outcome = await handle.wait({ until: ['acknowledged'], timeoutMs: ttlMs + 10_000 });
                            const evidence = outcome.lifecycle.evidence;
                            return {
                                kind: 'settled',
                                state: outcome.lifecycle.state,
                                receiptAlgo: outcome.lifecycle.receiptAlgo,
                                admittedDurable: evidence.admittedDurable,
                                elapsedMs: Date.now() - startedAtMs,
                                attemptOutcomes: evidence.attempts.map((attempt) => String(attempt.outcome)),
                                reason: evidence.reason
                            };
                        }
                        catch (error) {
                            return {
                                kind: 'refused-at-call',
                                message: error instanceof Error ? error.message : String(error),
                                elapsedMs: Date.now() - startedAtMs
                            };
                        }
                    },
                    leave: async (marker, ttlMs) => {
                        leftSend = await notes.sendWs({ marker }, { ttlMs });
                    },
                    readLeftSendState: () => leftSend?.lifecycle().state,
                    sendVolatile: async (marker) => {
                        await volatileNotes.sendWs({ marker });
                    },
                    reconnect: async () => {
                        await rallar.connect({ timeoutMs: 20_000 });
                        await rallar.ws.waitForOpen({ timeoutMs: 20_000 });
                        await rallar.rooms.join(groupId, { timeoutMs: 20_000, maxAttempts: 3 });
                    },
                    cleanup
                };
            }
            catch (error) {
                await cleanup().catch(() => undefined);
                throw error;
            }
        },
        { ...input, topicId: TOPIC_ID, typeId: TYPE_ID, volatileTypeId: VOLATILE_TYPE_ID }
    );
}

async function acquireReceiverProbe(page: Page, roomId: string): Promise<JSHandle<ReceiverProbe>> {
    return await page.evaluateHandle(
        async ({ apiBaseUrl, moduleUrl, groupId, topicId, noteTypeIds }) => {
            const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(moduleUrl);
            rallar.configure({ apiBaseUrl });
            rallar.setDefaults({ applicationId: 'ar-eye-hunter', workspaceId: 'default' });
            await rallar.connect({ timeoutMs: 20_000 });
            await rallar.ws.waitForOpen({ timeoutMs: 20_000 });
            const snapshot = await rallar.rooms.join(groupId, { timeoutMs: 20_000, maxAttempts: 3 });
            const received: string[] = [];
            const unsubscribes = noteTypeIds.map((typeId) =>
                rallar.messages.room<{ marker: string; }>({
                    roomId: snapshot.group.groupId,
                    topicId,
                    typeId,
                    purpose: 'notification',
                    access: 'members'
                }).onWs((payload) => {
                    received.push(payload.marker);
                })
            );
            return {
                received,
                cleanup: async () => {
                    for (const unsubscribe of unsubscribes) {
                        unsubscribe();
                    }
                    await rallar.disconnect();
                }
            };
        },
        {
            apiBaseUrl: config.apiBaseUrl,
            moduleUrl: rallarModuleUrl,
            groupId: roomId,
            topicId: TOPIC_ID,
            noteTypeIds: [TYPE_ID, VOLATILE_TYPE_ID]
        }
    );
}
