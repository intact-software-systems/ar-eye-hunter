import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { slowServerMessages } from '../slow-server-messages.ts';
import { withholdDirectMessages, type DirectMessageFault } from '../withhold-direct-messages.ts';
import {
    readBoundingBox,
    readCanvasHasInk,
    readTextContent
} from './board-browser.ts';
import {
    installLiveRtcFault,
    installLiveRtcRecorder,
    type LivePacketNumbers
} from './live-rtc-trial.ts';
import { workshopTest, type OpenWorkshopPlayer } from './workshop-test.ts';
import { decodeWorkshopFrame } from './workshop-wire.ts';

interface LivePlayer {
    readonly page: Page;
    /** Live packets the page received on its WebSocket. */
    readonly ws: LivePacketNumbers;
}

// Observe received packets at the browser transport boundary. A blocked player can still signal and use
// WebSocket, but cannot form an ICE pair without a TURN server.
async function openLivePlayer(player: OpenWorkshopPlayer, url: string, blocked: boolean): Promise<LivePlayer> {
    const ws: LivePacketNumbers = { preview: [], motion: [] };
    const page = await player(url, async (page) => {
        await page.evaluate(installLiveRtcFault, blocked);
        await page.evaluate(installLiveRtcRecorder);
        page.on('websocket', (socket) =>
            socket.on('framereceived', ({ payload }) => {
                const packet = decodeWorkshopFrame(payload);
                if (packet?.type === 'preview' || packet?.type === 'motion') {
                    ws[packet.type].push(packet.number);
                }
            }));
    });
    return { page, ws };
}

function readReceivedRtc(page: Page): Promise<LivePacketNumbers> {
    return page.evaluate(() => window.__dropworksLiveRtcReceived);
}

/** The host's frames advance a drop, so a slow machine takes longer over it; the wait lasts while the drop moves on. */
async function waitForDropEnd(host: LivePlayer, received: LivePacketNumbers): Promise<void> {
    const outcome = host.page.locator('#outcome');
    while (!(await outcome.isVisible())) {
        const last = received.motion.length;
        await expect.poll(async () => received.motion.length > last || await outcome.isVisible(), { timeout: 30000 })
            .toBe(true);
    }
}

// Three pages draw the drop at once, so a small picture keeps a slow machine near real time.
workshopTest.use({ playerViewport: { width: 480, height: 420 } });

workshopTest(
    'one drop streams to an RTC guest and falls back to WebSocket for a guest without ICE connectivity',
    async ({ player }) => {
        test.setTimeout(90000);
        const host = await openLivePlayer(player, '/', false);
        const invite = await host.page.locator('#invite').inputValue();
        const rtc = await openLivePlayer(player, invite, false);
        const fallback = await openLivePlayer(player, invite, true);
        await expect(host.page.locator('#room-status')).toContainText('3/4');
        const board = await readBoundingBox(host.page.locator('#drawing'));
        const x = board.x + board.width * .4;
        const y = board.y + board.height * .25;
        await host.page.mouse.move(x, y);
        await host.page.mouse.down();
        let move = 0;
        await expect.poll(async () => {
            await host.page.mouse.move(x + 25 + (move++ % 2) * 15, y + 12);
            const seen = (await readReceivedRtc(rtc.page)).preview;
            return seen.some((number) => fallback.ws.preview.includes(number));
        }, { timeout: 25000 }).toBe(true);
        for (const guest of [rtc, fallback]) {
            await expect.poll(() => readCanvasHasInk(guest.page.locator('#drawing'))).toBe(true);
        }
        await host.page.mouse.up();
        for (const seat of [host, rtc, fallback]) {
            await seat.page.locator('#drop').click();
        }
        await expect.poll(async () => {
            const frames = (await readReceivedRtc(rtc.page)).motion;
            return frames.some((number) => fallback.ws.motion.includes(number));
        }).toBe(true);
        const lastRtcFrame = await rtc.page.evaluate(() => {
            window.__dropworksLiveRtcFault.block();
            return Math.max(...window.__dropworksLiveRtcReceived.motion);
        });
        await expect.poll(() => rtc.ws.motion.some((number) => number > lastRtcFrame)).toBe(true);
        await waitForDropEnd(host, fallback.ws);
        for (const seat of [host, rtc, fallback]) {
            await expect(seat.page.locator('#outcome')).toBeVisible({ timeout: 30000 });
        }
        const result = await readTextContent(host.page.locator('#outcome'));
        for (const guest of [rtc, fallback]) {
            await expect(guest.page.locator('#outcome')).toHaveText(result);
        }
        const frames = (await readReceivedRtc(rtc.page)).motion;
        expect(rtc.ws.motion.filter((number) => frames.includes(number))).toEqual([]);
        expect((await readReceivedRtc(fallback.page)).motion).toEqual([]);
    }
);

// A message through the server would arrive after its one second, so only the browsers' own links can carry the round.
workshopTest(
    'two players draw and drop together while the server delivers every message 2.5 s late',
    async ({ player }) => {
        test.setTimeout(90000);
        const host = await player('/', (page) => slowServerMessages(page, 2500));
        const invite = await host.locator('#invite').inputValue();
        const guest = await player(invite, (page) => slowServerMessages(page, 2500));
        await expect(guest.locator('#room-status')).toContainText('2/4 players', { timeout: 20000 });
        const board = await readBoundingBox(guest.locator('#drawing'));
        await guest.locator('#drawing').click({ position: { x: board.width * .4, y: board.height * .25 } });
        for (const page of [host, guest]) {
            await expect(page.locator('#count')).toHaveText('1 shape', { timeout: 15000 });
        }
        await guest.getByRole('button', { name: 'Ready to drop' }).click();
        await expect(host.locator('#room-status')).toContainText('1 ready');
        await expect(guest.locator('#drop')).toHaveText('Keep drawing');
        await host.getByRole('button', { name: 'Ready to drop' }).click();
        for (const page of [host, guest]) {
            await expect(page.locator('#phase')).toHaveText('Under way', { timeout: 15000 });
        }
    }
);

workshopTest(
    'a guest keeps drawing with its host although nothing arrives over the open direct links',
    async ({ player }) => {
        test.setTimeout(90000);
        const links: DirectMessageFault[] = [];
        const openPlayer = (url: string) =>
            player(url, async (page) => {
                links.push(await withholdDirectMessages(page));
            });
        const host = await openPlayer('/');
        const guest = await openPlayer(await host.locator('#invite').inputValue());
        await expect(guest.locator('#room-status')).toContainText('2/4 players');
        await Promise.all(links.map((link) => link.setWithheld(true)));
        const board = await readBoundingBox(guest.locator('#drawing'));
        await guest.locator('#drawing').click({ position: { x: board.width * .4, y: board.height * .25 } });
        for (const page of [host, guest]) {
            await expect(page.locator('#count')).toHaveText('1 shape', { timeout: 5000 });
        }
        // A guest that hears nothing of its host for six and a half seconds waits for it to reconnect.
        const waiting = guest.locator('#room-status').filter({ hasText: 'Waiting for the host' });
        await expect(waiting.waitFor({ timeout: 10000 })).rejects.toThrow('Timeout');
        for (const link of links) {
            expect(await link.countLost()).toBeGreaterThan(0);
        }
    }
);
