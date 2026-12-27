import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    expectFullStackApiReady,
    loginThroughUi,
    readFullStackConfig,
    uniqueSuffix
} from './full-stack-helpers.ts';

interface RoomPage {
    readonly page: Page;
    readonly sessionId: string;
}

interface EnterRoomInput {
    readonly roomId: string;
    readonly creates: boolean;
}

const config = readFullStackConfig();
const rallarModuleUrl = `/@fs${
    path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..', 'packages/shared-web/browser/rallar.ts')
}`;
/** Four of these pass before the server takes over: long enough for a page of this app to load again and join. */
const RTC_ACK_TIMEOUT_MS = 4_000;
const NOTES = { topicId: 'app.black-box.hand-over', typeId: 'app.black-box.hand-over.note.v1' };

test.describe('a room message the server takes over from RTC', () => {
    test.skip(!config.enabled, config.skipReason);

    // The page keeps its session and loses what it had in memory. The third page has the message and never says so over
    // RTC, so the server takes over after the RTC receipt has run out (D1421).
    test('reaches a page that confirmed it over RTC and was loaded again', async ({ browser, request }) => {
        test.setTimeout(120_000);
        await expectFullStackApiReady(request, config);
        const suffix = uniqueSuffix();
        const roomId = `hand-over-${suffix}`;
        const contexts = await Promise.all(Array.from({ length: 3 }, () => browser.newContext()));
        try {
            const sender = await openRoomPage(contexts[0]!, `hand-over-a-${suffix}`, { roomId, creates: true });
            const reloading = await openRoomPage(contexts[1]!, `hand-over-b-${suffix}`, { roomId, creates: false });
            await contexts[2]!.addInitScript(dropRtcFrames, 'al.control.ack.');
            const silent = await openRoomPage(contexts[2]!, `hand-over-c-${suffix}`, { roomId, creates: false });
            await expect.poll(() => readReadyPeerCount(sender.page), { timeout: 30_000 }).toBe(2);

            const lifecycle = await sendNote(sender.page, roomId);
            await expect.poll(async () =>
                (await lifecycle.evaluate((handle) => handle.lifecycle())).evidence.confirmedRecipientPeerIds
            )
                .toEqual([reloading.sessionId]);
            // An RTC resend can reach the new page before the server does, and would hide what the server sends.
            await Promise.all([sender, silent].map(({ page }) => page.evaluate(dropRtcFrames, NOTES.typeId)));
            await reloading.page.reload();
            expect(await enterRoom(reloading.page, { roomId, creates: false })).toBe(reloading.sessionId);
            expect(await readReceived(reloading.page)).toEqual([]);

            await expect.poll(() => readReceived(reloading.page), { timeout: 30_000 }).toEqual(['ws']);
            await expect.poll(async () => (await lifecycle.evaluate((handle) => handle.lifecycle())).state, {
                timeout: 10_000
            })
                .toBe('acknowledged');
            const { evidence } = await lifecycle.evaluate((handle) => handle.lifecycle());
            expect(evidence.carrierFallback).toMatchObject({ from: 'rtc', to: 'ws', reason: 'receipt-exhausted' });
            expect(new Set(evidence.confirmedRecipientPeerIds)).toEqual(
                new Set([reloading.sessionId, silent.sessionId])
            );
            expect(await readReceived(silent.page)).toHaveLength(1);
        }
        finally {
            await Promise.all(contexts.map((context) => context.close()));
        }
    });
});

/** Runs in the page: from now on none of its frames whose type starts so leaves it over RTC. */
function dropRtcFrames(typeIdPrefix: string): void {
    const { send } = RTCDataChannel.prototype;
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, frame: string) {
        if (typeof frame !== 'string' || !frame.includes(`"typeId":"${typeIdPrefix}`)) {
            Reflect.apply(send, this, [frame]);
        }
    } as RTCDataChannel['send'];
}

async function openRoomPage(context: BrowserContext, username: string, room: EnterRoomInput): Promise<RoomPage> {
    const page = await context.newPage();
    await loginThroughUi({ page, config, user: config.userA, suffix: username });
    return { page, sessionId: await enterRoom(page, room) };
}

/** Joins with a listener that stands before the join, and keeps on the page by which carrier each note came. */
async function enterRoom(page: Page, room: EnterRoomInput): Promise<string> {
    return await page.evaluate(
        async ({ apiBaseUrl, moduleUrl, notes, roomId, creates }) => {
            const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(moduleUrl);
            rallar.configure({ apiBaseUrl });
            rallar.setDefaults({ applicationId: 'ar-eye-hunter', workspaceId: 'default' });
            const received: string[] = [];
            Reflect.set(globalThis, 'receivedNotes', received);
            await rallar.connect({ timeoutMs: 20_000 });
            if (creates) {
                await rallar.rooms.create({
                    groupId: roomId,
                    displayName: roomId,
                    joinMode: 'open',
                    timeoutMs: 20_000
                });
            }
            const channel = rallar.messages.room<string>({
                ...notes,
                roomId,
                purpose: 'notification',
                access: 'members'
            });
            channel.onRtc(() => {
                received.push('rtc');
            });
            channel.onWs(() => {
                received.push('ws');
            });
            if (!creates) {
                await rallar.rooms.join(roomId, { timeoutMs: 20_000, maxAttempts: 3 });
            }
            return rallar.session()!.sessionId;
        },
        { apiBaseUrl: config.apiBaseUrl, moduleUrl: rallarModuleUrl, notes: NOTES, ...room }
    );
}

async function readReadyPeerCount(page: Page): Promise<number> {
    return await page.evaluate(async (moduleUrl) => {
        const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(moduleUrl);
        return rallar.rtc.readyPeerIds().length;
    }, rallarModuleUrl);
}

async function readReceived(page: Page): Promise<readonly string[]> {
    return await page.evaluate(() => Reflect.get(globalThis, 'receivedNotes'));
}

async function sendNote(page: Page, roomId: string) {
    return await page.evaluateHandle(
        async ({ moduleUrl, notes, roomId, timeoutMs }) => {
            const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(moduleUrl);
            return await rallar.messages.room<string>({ ...notes, roomId, purpose: 'notification', access: 'members' })
                .send('note', {
                    strategy: 'rtc-with-ws-fallback',
                    ack: 'receiver',
                    ttlMs: 60_000,
                    qos: { ack: { algo: 'receiver', opts: { timeoutMs } } }
                });
        },
        { moduleUrl: rallarModuleUrl, notes: NOTES, roomId, timeoutMs: RTC_ACK_TIMEOUT_MS }
    );
}
