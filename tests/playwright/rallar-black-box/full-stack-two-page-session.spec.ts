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

interface SendReading {
    readonly state: string;
    readonly receiptAlgo: string;
    readonly admittedDurable: boolean | undefined;
    readonly waitStatus: string;
    readonly elapsedMs: number;
    readonly attemptOutcomes: readonly string[];
    readonly failure: string | undefined;
    readonly reason: string | undefined;
}

interface SessionPageProbe {
    readonly sessionId: string;
    readonly roomId: string;
    readonly socketEvents: SocketEvent[];
    readSocket(): SocketReading;
    readOwnerLockHolder(): Promise<OwnerLockHolder>;
    send(marker: string, ttlMs: number): Promise<SendReading>;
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

interface TwoPageObservations {
    readonly sameSession: boolean;
    readonly alone: Readonly<{ socket: SocketReading; ownerLock: OwnerLockHolder; send: SendReading; }>;
    readonly afterSecondConnect: BothPagesReading;
    readonly settled: BothPagesReading;
    readonly sendFromFirst: SendReading;
    readonly sendFromSecond: SendReading;
    readonly afterSends: BothPagesReading;
    readonly received: readonly string[];
    readonly firstSocketEvents: readonly SocketEvent[];
    readonly secondSocketEvents: readonly SocketEvent[];
}

interface SessionPageProbeInput {
    readonly apiBaseUrl: string;
    readonly moduleUrl: string;
    readonly label: PageLabel;
    readonly roomId: string | undefined;
    readonly roomName: string;
}

const config = readFullStackConfig();
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const rallarModuleUrl = `/@fs${path.join(repoRoot, 'packages/shared-web/browser/rallar.ts')}`;
const TOPIC_ID = 'app.black-box.two-page-session';
const TYPE_ID = 'app.black-box.two-page-session.note.v1';
/** Each send's own deadline: long enough for a receipt over a healthy socket, short enough to watch one lapse. */
const SEND_TTL_MS = 15_000;
/** How long the pages are left alone after the second connect before the sockets and the lock are read again. */
const SETTLE_MS = 8_000;

/**
 * States what `main` does today with two pages of one session connected at once, each step in its own words. None of
 * it is a requirement: no ruling says which of it is wanted. A step that fails names the behaviour that changed.
 */
test.describe('full-stack two pages of one session', () => {
    test.skip(!config.enabled, config.skipReason);

    test('observes the socket, the durable-owner lock and a durable ws send from each page', async ({ browser, page, request }) => {
        test.setTimeout(180_000);
        await expectFullStackApiReady(request, config);

        const suffix = uniqueSuffix();
        const receiverContext = await browser.newContext();
        const probes: JSHandle<{ cleanup(): Promise<void>; }>[] = [];
        try {
            const receiverPage = await receiverContext.newPage();
            await loginThroughUi({ page, config, user: config.userA, suffix: `two-page-a-${suffix}` });
            await loginThroughUi({ page: receiverPage, config, user: config.userB, suffix: `two-page-b-${suffix}` });

            const first = await acquireSessionPageProbe(page, toSessionPageProbeInput('first', undefined, suffix));
            probes.push(first);
            const { roomId, sessionId } = await first.evaluate((probe) => ({
                roomId: probe.roomId,
                sessionId: probe.sessionId
            }));
            const receiverProbe = await acquireReceiverProbe(receiverPage, roomId);
            probes.push(receiverProbe);
            const alone = await readFirstPageAlone(first);

            const secondPage = await page.context().newPage();
            await secondPage.goto(page.url());
            await expect(secondPage.locator('.run-header')).toContainText(config.userA.username);
            const second = await acquireSessionPageProbe(secondPage, toSessionPageProbeInput('second', roomId, suffix));
            probes.push(second);

            const afterSecondConnect = await readBothPages(first, second);
            await page.waitForTimeout(SETTLE_MS);
            const settled = await readBothPages(first, second);
            const [sendFromFirst, sendFromSecond] = await Promise.all([
                sendFromPage(first, 'first-page-beside-second'),
                sendFromPage(second, 'second-page-beside-first')
            ]);
            const observed: TwoPageObservations = {
                sameSession: sessionId === await second.evaluate((probe) => probe.sessionId),
                alone,
                afterSecondConnect,
                settled,
                sendFromFirst,
                sendFromSecond,
                afterSends: await readBothPages(first, second),
                received: await receiverProbe.evaluate((probe) => [...probe.received]),
                firstSocketEvents: await first.evaluate((probe) => [...probe.socketEvents]),
                secondSocketEvents: await second.evaluate((probe) => [...probe.socketEvents])
            };
            await test.info().attach('two-page-session-observations.json', {
                body: JSON.stringify(observed, null, 2),
                contentType: 'application/json'
            });

            await expectFirstPageAloneObservations(observed);
            await expectSocketAndLockObservations(observed);
            await expectSendObservations(observed);
        }
        finally {
            for (const probe of probes.reverse()) {
                await probe.evaluate(async (held) => await held.cleanup()).catch(() => undefined);
            }
            await receiverContext.close();
        }
    });
});

async function expectFirstPageAloneObservations(observed: TwoPageObservations): Promise<void> {
    await test.step('observed: the second page restores the first page\'s session', () => {
        expect(observed.sameSession).toBe(true);
    });
    await test.step('observed: alone, the first page holds the socket and the durable-owner lock', () => {
        expect(observed.alone.socket.isOpen).toBe(true);
        expect(observed.alone.ownerLock).toBe('first');
    });
    await test.step('observed: alone, the first page\'s durable ws send is submitted, received and acknowledged', () => {
        expect(observed.alone.send).toMatchObject({
            state: 'acknowledged',
            receiptAlgo: 'receiver',
            admittedDurable: true,
            attemptOutcomes: ['sent']
        });
        expect(observed.received).toContain('first-page-alone');
    });
}

async function expectSocketAndLockObservations(observed: TwoPageObservations): Promise<void> {
    const readings = [observed.afterSecondConnect, observed.settled, observed.afterSends];
    await test.step('observed: the second connect takes the socket, and the first page\'s closes as connection-replaced', () => {
        expect(observed.firstSocketEvents).toContainEqual(
            expect.objectContaining({ kind: 'close', code: 1000, reason: 'connection-replaced' })
        );
        expect(observed.afterSecondConnect.firstSocket.isOpen).toBe(false);
        expect(observed.afterSecondConnect.secondSocket.isOpen).toBe(true);
    });
    await test.step('observed: the first page does not reconnect, 8 s later or after the sends', () => {
        expect(observed.firstSocketEvents.at(-1)).toMatchObject({ kind: 'close', reason: 'connection-replaced' });
        for (const reading of readings) {
            expect(reading.firstSocket).toMatchObject({ isOpen: false, reconnecting: false, reconnectEnabled: false });
        }
    });
    await test.step('observed: the second page keeps the socket and sees no close', () => {
        expect(observed.secondSocketEvents.map((event) => event.kind)).not.toContain('close');
        for (const reading of readings) {
            expect(reading.secondSocket.isOpen).toBe(true);
        }
    });
    await test.step('observed: the durable-owner lock stays with the first page, the page without the socket', () => {
        for (const reading of readings) {
            expect(reading.ownerLockReadByFirst).toBe('first');
            expect(reading.ownerLockReadBySecond).toBe('first');
        }
    });
}

async function expectSendObservations(observed: TwoPageObservations): Promise<void> {
    const unsubmitted = {
        state: 'expired',
        receiptAlgo: 'receiver',
        admittedDurable: true,
        attemptOutcomes: ['not-ready'],
        failure: JSON.stringify({ kind: 'expired' })
    };
    await test.step('observed: beside the second page, the first page\'s durable ws send answers not-ready and expires', () => {
        expect(observed.sendFromFirst).toMatchObject(unsubmitted);
    });
    await test.step('observed: the second page\'s durable ws send answers not-ready and expires as well', () => {
        expect(observed.sendFromSecond).toMatchObject(unsubmitted);
    });
    await test.step('observed: the receiver gets only the send made while the first page was alone', () => {
        expect(observed.received).toEqual(['first-page-alone']);
    });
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

async function readFirstPageAlone(first: JSHandle<SessionPageProbe>): Promise<TwoPageObservations['alone']> {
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
        async ({ apiBaseUrl, moduleUrl, label, roomId, roomName, topicId, typeId }) => {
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
                const notes = rallar.messages.room<{ marker: string; }>({
                    roomId: snapshot.group.groupId,
                    topicId,
                    typeId,
                    purpose: 'notification',
                    access: 'members',
                    durability: 'local-outbox'
                });

                return {
                    sessionId: session.sessionId,
                    roomId: snapshot.group.groupId,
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
                        const handle = await notes.sendWs({ marker }, { ttlMs });
                        const outcome = await handle.wait({ until: ['acknowledged'], timeoutMs: ttlMs + 10_000 });
                        const evidence = outcome.lifecycle.evidence;
                        return {
                            state: outcome.lifecycle.state,
                            receiptAlgo: outcome.lifecycle.receiptAlgo,
                            admittedDurable: evidence.admittedDurable,
                            waitStatus: outcome.status,
                            elapsedMs: Date.now() - startedAtMs,
                            attemptOutcomes: evidence.attempts.map((attempt) => String(attempt.outcome)),
                            failure: evidence.failure === undefined ? undefined : JSON.stringify(evidence.failure),
                            reason: evidence.reason
                        };
                    },
                    cleanup
                };
            }
            catch (error) {
                await cleanup().catch(() => undefined);
                throw error;
            }
        },
        { ...input, topicId: TOPIC_ID, typeId: TYPE_ID }
    );
}

async function acquireReceiverProbe(page: Page, roomId: string): Promise<JSHandle<ReceiverProbe>> {
    return await page.evaluateHandle(
        async ({ apiBaseUrl, moduleUrl, groupId, topicId, typeId }) => {
            const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(moduleUrl);
            rallar.configure({ apiBaseUrl });
            rallar.setDefaults({ applicationId: 'ar-eye-hunter', workspaceId: 'default' });
            await rallar.connect({ timeoutMs: 20_000 });
            await rallar.ws.waitForOpen({ timeoutMs: 20_000 });
            const snapshot = await rallar.rooms.join(groupId, { timeoutMs: 20_000, maxAttempts: 3 });
            const received: string[] = [];
            const unsubscribe = rallar.messages.room<{ marker: string; }>({
                roomId: snapshot.group.groupId,
                topicId,
                typeId,
                purpose: 'notification',
                access: 'members',
                durability: 'local-outbox'
            }).onWs((payload) => {
                received.push(payload.marker);
            });
            return {
                received,
                cleanup: async () => {
                    unsubscribe();
                    await rallar.disconnect();
                }
            };
        },
        {
            apiBaseUrl: config.apiBaseUrl,
            moduleUrl: rallarModuleUrl,
            groupId: roomId,
            topicId: TOPIC_ID,
            typeId: TYPE_ID
        }
    );
}
