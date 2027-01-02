import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';

import { toALJsonText } from '../../../packages/shared-test/shared/to-al-json-text.ts';
import {
    expectFullStackApiReady,
    loginThroughUi,
    readFullStackConfig,
    uniqueSuffix
} from './full-stack-helpers.ts';

const config = readFullStackConfig();
const rallarModuleUrl = `/@fs${
    path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..', 'packages/shared-web/browser/rallar.ts')
}`;
const NOTES = { topicId: 'app.black-box.connecting', typeId: 'app.black-box.connecting.note.v1' };
const MESSAGES = 5;
/** Longer than a page needs to take the notes and confirm them. */
const HELD_CONNECT_MS = 2_000;

test.describe('messages that come while a page connects', () => {
    test.skip(!config.enabled, config.skipReason);

    // The page's socket is open before its connect has read the state over HTTP. What the server sends it in between must
    // reach the app once it listens, and count as delivered no sooner (D1512).
    for (const connect of ['first', 'after a reload'] as const) {
        test(`reach the app once its connect is done, and are confirmed no sooner: ${connect}`, async ({ browser, request }) => {
            test.setTimeout(120_000);
            await expectFullStackApiReady(request, config);
            const suffix = uniqueSuffix();
            const contexts = await Promise.all(Array.from({ length: 2 }, () => browser.newContext()));
            try {
                const sender = await openPage(contexts[0]!, `connecting-a-${suffix}`);
                await startConnect(sender);
                await finishConnect(sender);
                const receiver = await openPage(contexts[1]!, `connecting-b-${suffix}`);
                if (connect === 'after a reload') {
                    await startConnect(receiver);
                    await finishConnect(receiver);
                    await receiver.reload();
                }
                const heldReads = await holdStateReads(receiver);
                const confirmedMsgIds = observeConfirmedMsgIds(receiver);
                const receiverId = await startConnect(receiver);
                await expect.poll(() => heldReads.length, { timeout: 20_000 }).toBeGreaterThan(0);

                const sent = await sendNotes(sender, receiverId);
                const sentMsgIds = await sent.evaluate((handles) =>
                    handles.map((handle) => handle.lifecycle().msgId).sort()
                );
                await receiver.waitForTimeout(HELD_CONNECT_MS);
                expect(confirmedMsgIds.filter((msgId) => sentMsgIds.includes(msgId))).toEqual([]);
                expect(await readReceived(receiver)).toEqual([]);

                await receiver.unroute('**/*');
                await Promise.all(heldReads.map((route) => route.continue()));
                await finishConnect(receiver);
                await expect.poll(async () => [...await readReceived(receiver)].sort(), { timeout: 30_000 })
                    .toEqual(Array.from({ length: MESSAGES }, (_, index) => `note-${index}`));
                // Read at the receiver: a server's memory sweep can refuse its confirmation of a unicast without a room.
                await expect.poll(() => confirmedMsgIds.filter((msgId) => sentMsgIds.includes(msgId)).sort(), {
                    timeout: 30_000
                })
                    .toEqual(sentMsgIds);
                expect(await readReceived(receiver)).toHaveLength(MESSAGES);
            }
            finally {
                await Promise.all(contexts.map((context) => context.close()));
            }
        });
    }
});

/** Holds each read of the state that a connect makes once its socket is open. */
async function holdStateReads(page: Page): Promise<readonly Route[]> {
    const held: Route[] = [];
    await page.route('**/*', async (route) => {
        const request = route.request();
        if (request.method() === 'GET' && new URL(request.url()).pathname.startsWith('/api/state/')) {
            held.push(route);
            return;
        }
        await route.fallback();
    });
    return held;
}

/** The messages the page confirms from now on, in the order it does, on each socket it opens. */
function observeConfirmedMsgIds(page: Page): readonly string[] {
    const confirmed: string[] = [];
    page.on('websocket', (socket) =>
        socket.on('framesent', ({ payload }) => {
            const control = parseALControlMessage(JSON.parse(toALJsonText(payload.toString())));
            if (control?.type === 'ack') {
                confirmed.push(control.payload.ackedMsgId);
            }
        }));
    return confirmed;
}

async function openPage(context: BrowserContext, username: string): Promise<Page> {
    const page = await context.newPage();
    await loginThroughUi({ page, config, user: config.userA, suffix: username });
    return page;
}

/** Listens, as an app does, before it connects, and leaves the connect running. Answers the page's session id. */
async function startConnect(page: Page): Promise<string> {
    return await page.evaluate(
        async ({ apiBaseUrl, moduleUrl, notes }) => {
            const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(moduleUrl);
            rallar.configure({ apiBaseUrl });
            rallar.setDefaults({ applicationId: 'ar-eye-hunter', workspaceId: 'default' });
            const received: string[] = [];
            Reflect.set(globalThis, 'receivedNotes', received);
            rallar.messages.ws.onMessage<string>(notes, (note) => {
                received.push(note.payload);
            });
            Reflect.set(globalThis, 'connecting', rallar.connect({ timeoutMs: 60_000 }));
            return rallar.session()!.sessionId;
        },
        { apiBaseUrl: config.apiBaseUrl, moduleUrl: rallarModuleUrl, notes: NOTES }
    );
}

async function finishConnect(page: Page): Promise<void> {
    await page.evaluate(async () => {
        await Reflect.get(globalThis, 'connecting');
    });
}

async function readReceived(page: Page): Promise<readonly string[]> {
    return await page.evaluate(() => Reflect.get(globalThis, 'receivedNotes'));
}

async function sendNotes(page: Page, peerId: string) {
    return await page.evaluateHandle(
        async ({ moduleUrl, notes, peerId, count }) => {
            const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(moduleUrl);
            return await Promise.all(Array.from({ length: count }, (_, index) =>
                rallar.messages.ws.send({
                    ...notes,
                    peerId,
                    payload: `note-${index}`,
                    ack: 'receiver',
                    ttlMs: 60_000
                })));
        },
        { moduleUrl: rallarModuleUrl, notes: NOTES, peerId, count: MESSAGES }
    );
}
