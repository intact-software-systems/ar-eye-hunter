import { devices, expect, type Locator, type Page } from '@playwright/test';

import { installAnimationFrameGate } from '../../../packages/shared-test/install-animation-frame-gate.ts';

import { roomBrowserTest } from '../room-browser-fixture.ts';
import { appointArenaDirector, openArenaOperations, signInRoomPlayer } from '../room-player-journey.ts';
import { RoomSocketInterruption } from '../room-socket-interruption.ts';

/** Longer than a hidden panel's read takes to open a socket: one did so 0.4 s after its tab was shown again. */
const QUIET_MS = 5_000;

roomBrowserTest.beforeEach(() => {
    roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local server and built SPA.');
});

roomBrowserTest(
    'a duplicated tab leaves one live tab, and the player chooses which one plays the running match',
    async ({ page: first, guest: bob }) => {
        await first.context().addInitScript(installAnimationFrameGate);
        const arena = await createArena(first, 'alice');
        await signInRoomPlayer(bob, 'bob', 'arena');
        await bob.getByRole('button', { name: 'Quick Join', exact: true }).click();
        await expect(activeArena(bob)).toContainText(arena);
        await appointArenaDirector(first);
        await first.getByRole('button', { name: '1m', exact: true }).click();
        const matchId = await readMatchId(bob);

        const firstSockets = countRoomSockets(first);
        await setDrawing(first, 'pause');
        const second = await duplicateTab(first);
        await expect(replacedNotice(first)).toBeVisible();
        await expect(reconnectButton(first)).toBeFocused();
        await first.keyboard.press('Escape');
        await expect(replacedNotice(first)).toBeVisible();
        await expect(first.getByRole('region', { name: 'Arena operations' })).toHaveCount(0);
        await expect(activeArena(second)).toContainText(arena);

        const secondSockets = countRoomSockets(second);
        await first.waitForTimeout(QUIET_MS);
        expect([firstSockets.opened, secondSockets.opened]).toEqual([0, 0]);
        await expect(replacedNotice(second)).toHaveCount(0);

        await setDrawing(second, 'pause');
        await setDrawing(first, 'resume');
        await reconnectButton(first).click();
        await expect(replacedNotice(second)).toBeVisible();
        await expect(replacedNotice(first)).toHaveCount(0);
        await expect(activeArena(first)).toContainText(arena);
        await expect(gameCanvas(first)).toHaveAttribute('data-arena-match-id', matchId);
        await expect(gameCanvas(bob)).toHaveAttribute('data-arena-match-id', matchId);

        await first.waitForTimeout(QUIET_MS);
        expect([firstSockets.opened, secondSockets.opened]).toEqual([1, 0]);
        await expect(replacedNotice(first)).toHaveCount(0);
    }
);

roomBrowserTest(
    'a tab hidden and shown again returns to its arena and its running match by itself',
    async ({ page, guest: bob }) => {
        await page.addInitScript(installPageVisibility);
        const arena = await createArena(page, 'alice');
        await signInRoomPlayer(bob, 'bob', 'arena');
        await bob.getByRole('button', { name: 'Quick Join', exact: true }).click();
        await expect(activeArena(bob)).toContainText(arena);
        await appointArenaDirector(page);
        await page.getByRole('button', { name: '3m', exact: true }).click();
        const matchId = await readMatchId(bob);
        const sockets = countRoomSockets(page);

        await setVisibility(page, 'hidden');
        await expect(page.getByText('Rejoining arena...').first()).toBeVisible();
        await page.waitForTimeout(QUIET_MS);
        expect(sockets.opened).toBe(0);

        await setVisibility(page, 'visible');
        await expect(page.getByText('Rejoining arena...', { exact: true })).toHaveCount(0);
        await expect(activeArena(page)).toContainText(arena);
        await expect(page.getByRole('alertdialog')).toHaveCount(0);
        await expect(gameCanvas(page)).toHaveAttribute('data-arena-match-id', matchId);
        await expect(gameCanvas(bob)).toHaveAttribute('data-arena-match-id', matchId);
        await page.waitForTimeout(QUIET_MS);
        expect(sockets.opened).toBe(1);
    }
);

roomBrowserTest(
    'a hidden guest returns to the running match, and is told when the arena is closed to them',
    async ({ page, guest: bob }) => {
        await bob.addInitScript(installPageVisibility);
        const arena = await createArena(page, 'alice');
        await signInRoomPlayer(bob, 'bob', 'arena');
        await bob.getByRole('button', { name: 'Quick Join', exact: true }).click();
        await expect(activeArena(bob)).toContainText(arena);
        await appointArenaDirector(page);
        await page.getByRole('button', { name: '3m', exact: true }).click();
        const matchId = await readMatchId(bob);

        await setVisibility(bob, 'hidden');
        await bob.waitForTimeout(QUIET_MS);
        await setVisibility(bob, 'visible');
        await expect(bob.getByText('2 hunters linked').first()).toBeVisible();
        await bob.getByRole('button', { name: /^Squad Link/ }).click();
        await expect(bob.getByText('Arena host: fresh')).toBeVisible();
        await expect(activeArena(bob)).toContainText(arena);
        await expect(gameCanvas(bob)).toHaveAttribute('data-arena-match-id', matchId);

        await setVisibility(bob, 'hidden');
        await page.getByRole('button', { name: /^Ban / }).click();
        await page.getByRole('button', { name: 'Confirm ban', exact: true }).click();
        await expect(page.getByRole('region', { name: 'Room moderation', exact: true }).getByRole('status'))
            .toContainText('was banned');
        await setVisibility(bob, 'visible');
        await expect(bob.getByText(/^You are no longer in your arena\./)).toBeVisible();
        await expect(activeArena(bob)).toHaveCount(0);
        await expect(bob.getByRole('button', { name: 'New Arena', exact: true })).toBeEnabled();
    }
);

roomBrowserTest('a dropped socket that reconnects by itself shows no notice', async ({ page }) => {
    const network = await RoomSocketInterruption.install(page);
    const arena = await createArena(page, 'alice');

    await network.disconnect();
    await page.waitForTimeout(QUIET_MS);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await network.reconnect();

    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(activeArena(page)).toContainText(arena);
});

for (const device of ['iPhone 14 Pro', 'iPhone 14 Pro landscape'] as const) {
    roomBrowserTest(`the notice fits an ${device} and can be tapped`, async ({ browser, baseURL }, testInfo) => {
        const { defaultBrowserType: _, ...phone } = devices[device];
        const context = await browser.newContext({ ...phone, baseURL });
        try {
            const page = await context.newPage();
            await signInRoomPlayer(page, 'alice', 'arena');
            await expect(page.getByRole('button', { name: 'New Arena', exact: true })).toBeEnabled();
            await duplicateTab(page);

            await expect(replacedNotice(page)).toBeInViewport({ ratio: 1 });
            await page.screenshot({ path: testInfo.outputPath('disconnected-tab.png') });
            const button = await reconnectButton(page).boundingBox();
            expect(button?.height).toBeGreaterThanOrEqual(44);
            await reconnectButton(page).tap();
            await expect(replacedNotice(page)).toHaveCount(0);
        }
        finally {
            await context.close();
        }
    });
}

async function createArena(page: Page, username: string): Promise<string> {
    await signInRoomPlayer(page, username, 'arena');
    await page.getByRole('button', { name: 'New Arena', exact: true }).click();
    await expect(activeArena(page)).toHaveCount(1);
    return await activeArena(page).locator('span').innerText();
}

/** A tab opened by its page starts with a copy of the page's session storage, as the browser's Duplicate does. */
async function duplicateTab(page: Page): Promise<Page> {
    const [duplicate] = await Promise.all([
        page.waitForEvent('popup'),
        page.evaluate(() => void window.open(location.href))
    ]);
    await openArenaOperations(duplicate);
    return duplicate;
}

/**
 * Only the tab being connected draws: three software-rendered arenas on one machine delay the server clock's samples
 * past the bound a connection needs.
 */
async function setDrawing(page: Page, drawing: 'pause' | 'resume'): Promise<void> {
    await page.evaluate((change) => window.dispatchEvent(new Event(`test-${change}-animation-frames`)), drawing);
}

function countRoomSockets(page: Page): { opened: number; } {
    const sockets = { opened: 0 };
    page.on('websocket', (socket) => {
        if (new URL(socket.url()).pathname.startsWith('/api/ws/')) {
            sockets.opened += 1;
        }
    });
    return sockets;
}

/** Headless Chromium never hides a tab, so the page reads the visibility the test gives it. */
function installPageVisibility(): void {
    let visibility: DocumentVisibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', { get: () => visibility });
    Object.defineProperty(document, 'hidden', { get: () => visibility === 'hidden' });
    window.addEventListener('test-visibility', (event) => {
        visibility = (event as CustomEvent<DocumentVisibilityState>).detail;
        document.dispatchEvent(new Event('visibilitychange'));
    });
}

async function setVisibility(page: Page, visibility: DocumentVisibilityState): Promise<void> {
    await page.evaluate((detail) => window.dispatchEvent(new CustomEvent('test-visibility', { detail })), visibility);
}

async function readMatchId(page: Page): Promise<string> {
    await expect(gameCanvas(page)).toHaveAttribute('data-arena-match-id', /^match:/);
    return await gameCanvas(page).getAttribute('data-arena-match-id') ?? '';
}

function gameCanvas(page: Page): Locator {
    return page.getByLabel('AR Eye Hunter gameplay canvas');
}

function activeArena(page: Page): Locator {
    return page.locator('.room-row.active');
}

function replacedNotice(page: Page): Locator {
    return page.getByRole('alertdialog', { name: 'AR Eye Hunter is open in another tab' });
}

function reconnectButton(page: Page): Locator {
    return page.getByRole('button', { name: 'Reconnect this tab', exact: true });
}
