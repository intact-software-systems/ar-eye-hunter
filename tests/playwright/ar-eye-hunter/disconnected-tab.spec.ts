import { devices, expect, type Locator, type Page } from '@playwright/test';

import { installAnimationFrameGate } from '../../../packages/shared-test/install-animation-frame-gate.ts';

import { COMPACT_GAME_WINDOW, setGameWindow } from '../game-window.ts';
import { installPageVisibility, setPageVisibility } from '../page-visibility.ts';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import { appointArenaDirector, openArenaOperations, signInRoomPlayer } from '../room-player-journey.ts';
import { RoomSocketInterruption } from '../room-socket-interruption.ts';
import { startArenaPlayCapture, type ArenaPlayObservation, type ObservedPose } from './arena-play-capture.ts';

/** Longer than a hidden panel's read takes to open a socket: one did so 0.4 s after its tab was shown again. */
const QUIET_MS = 5_000;
const INPUT_LANE_LABEL = 'rtc-game-input';
const GAME_LANE_LABELS = [
    INPUT_LANE_LABEL,
    'rtc-game-intent',
    'rtc-game-metrics',
    'rtc-game-replication',
    'rtc-game-snapshot',
    'rtc-realtime'
];
/** Longer than a server clock reading stays valid: 30 s, or about 8 min under #1268, where drift alone ends it. */
const CLOCK_OUTLIVED_MS = 10 * 60_000;
/** The next use of the clock ends the connection, its renewal after 15 s at the latest; the return starts at once. */
const RETURN_TIMEOUT_MS = 30_000;
/** Software-rendered pages took 3 to 6 s after the new socket at 480x270, and 9 to 26 s after a return at full size. */
const LANES_OPEN_TIMEOUT_MS = 45_000;
/** The close reason is the one the page gives its socket when, and only when, its server clock ended. */
const RETURNED_ONCE = {
    player: { opened: 1, closed: 1, closeReasons: ['server-clock-unavailable'] },
    other: { opened: 0, closed: 0, closeReasons: [] }
};
/** The director publishes every 2 to 3 s on a machine that draws 3 frames a second. */
const POSE_TIMEOUT_MS = 20_000;

roomBrowserTest.beforeEach(() => {
    roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local server and built SPA.');
});

roomBrowserTest(
    'a duplicated tab leaves one live tab, and the player chooses which one plays the running match',
    async ({ page: first, guest: bob }) => {
        await setGameWindow([first, bob], COMPACT_GAME_WINDOW);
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
        await setGameWindow([second], COMPACT_GAME_WINDOW);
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

        await setPageVisibility(page, 'hidden');
        await expect(page.getByText('Rejoining arena...').first()).toBeVisible();
        await page.waitForTimeout(QUIET_MS);
        expect(sockets.opened).toBe(0);

        await setPageVisibility(page, 'visible');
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

        await setPageVisibility(bob, 'hidden');
        await bob.waitForTimeout(QUIET_MS);
        await setPageVisibility(bob, 'visible');
        await expect(bob.getByText('2 hunters linked').first()).toBeVisible();
        await bob.getByRole('button', { name: /^Squad Link/ }).click();
        await expect(bob.getByText('Arena host: fresh')).toBeVisible();
        await expect(activeArena(bob)).toContainText(arena);
        await expect(gameCanvas(bob)).toHaveAttribute('data-arena-match-id', matchId);

        await setPageVisibility(bob, 'hidden');
        await page.getByRole('button', { name: /^Ban / }).click();
        await page.getByRole('button', { name: 'Confirm ban', exact: true }).click();
        await expect(page.getByRole('region', { name: 'Room moderation', exact: true }).getByRole('status'))
            .toContainText('was banned');
        await setPageVisibility(bob, 'visible');
        await expect(bob.getByText(/^You are not in an arena\./)).toBeVisible();
        await expect(activeArena(bob)).toHaveCount(0);
        await expect(bob.getByRole('button', { name: 'New Arena', exact: true })).toBeEnabled();
    }
);

for (
    const { role, outcome } of [
        { role: 'director', outcome: 'its poses reach the guest' },
        { role: 'guest', outcome: 'the director accepts its poses' }
    ] as const
) {
    roomBrowserTest(
        `a visible ${role} whose server clock ends returns with its game lanes, and ${outcome}`,
        async ({ page: alice, guest: bob }) => {
            // 60 s to sign both players in and start the match, then each wait below at its own limit.
            roomBrowserTest.setTimeout(
                60_000 + 2 * LANES_OPEN_TIMEOUT_MS + RETURN_TIMEOUT_MS + 2 * POSE_TIMEOUT_MS
            );
            const [player, other] = role === 'director' ? [alice, bob] : [bob, alice];
            await player.addInitScript(installMonotonicSkip, CLOCK_OUTLIVED_MS);
            const observed = { player: await startArenaPlayCapture(player), other: await startArenaPlayCapture(other) };
            const readOpenLanes = (sinceEpochMs: number) => [
                lanesOpenedSince(observed.player, sinceEpochMs),
                lanesOpenedSince(observed.other, sinceEpochMs)
            ];
            const arena = await createArena(alice, 'alice');
            await signInRoomPlayer(bob, 'bob', 'arena');
            await bob.getByRole('button', { name: 'Quick Join', exact: true }).click();
            await expect(activeArena(bob)).toContainText(arena);
            await appointArenaDirector(alice);
            await alice.getByRole('button', { name: '3m', exact: true }).click();
            const matchId = await readMatchId(bob);
            // At full size the drawing stalls the page until the clock of the other page ends too.
            await setGameWindow([alice, bob], COMPACT_GAME_WINDOW);
            await expect.poll(() => readOpenLanes(0), { timeout: LANES_OPEN_TIMEOUT_MS })
                .toEqual([GAME_LANE_LABELS, GAME_LANE_LABELS]);

            const skippedAt = Date.now();
            // Read with every result below, so another close of either page shows as that and not as a lost pose.
            const readSockets = () => ({
                player: roomSocketsSince(observed.player, skippedAt),
                other: roomSocketsSince(observed.other, skippedAt)
            });
            await player.evaluate(() => window.dispatchEvent(new Event('test-monotonic-skip')));
            await expect.poll(readSockets, {
                message: 'the server clock ends the connection of that page alone, which makes a new one',
                timeout: RETURN_TIMEOUT_MS
            }).toEqual(RETURNED_ONCE);
            const returnedAt = readReturnEpochMs(observed.player, skippedAt);
            // The other page can offer lanes that the returned page does not use, so open lanes alone prove nothing.
            await expect.poll(() => ({ ...readSockets(), lanes: readOpenLanes(returnedAt) }), {
                message: 'both pages open every game lane again',
                timeout: LANES_OPEN_TIMEOUT_MS
            }).toEqual({ ...RETURNED_ONCE, lanes: [GAME_LANE_LABELS, GAME_LANE_LABELS] });
            const username = role === 'director' ? 'alice' : 'bob';
            const readArrived = () => posesOverReopenedLane(observed.other, username, returnedAt);
            await expect.poll(() => ({ ...readSockets(), arrived: readArrived().length > 0 }), {
                message: 'a pose of the returned player reaches the other page',
                timeout: POSE_TIMEOUT_MS
            }).toEqual({ ...RETURNED_ONCE, arrived: true });
            if (role === 'guest') {
                // Sent by the director's own page: were the guest the director, their page would accept itself.
                const isPublished = () => {
                    const arrived = readArrived();
                    return posesFrom(observed.other, username, 'director')
                        .some((pose) => pose.direction === 'sent' && arrived.includes(pose.sentAtEpochMs));
                };
                await expect.poll(() => ({ ...readSockets(), published: isPublished() }), {
                    message: 'the director accepts such a pose and publishes it',
                    timeout: POSE_TIMEOUT_MS
                }).toEqual({ ...RETURNED_ONCE, published: true });
            }
            await expect(activeArena(player)).toContainText(arena);
            await expect(gameCanvas(player)).toHaveAttribute('data-arena-match-id', matchId);
        }
    );
}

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

roomBrowserTest(
    'a visible player without a network reads in every place that the page is returning to the arena',
    async ({ page, guest: bob }) => {
        const network = await RoomSocketInterruption.install(bob);
        const arena = await createArena(page, 'alice');
        await signInRoomPlayer(bob, 'bob', 'arena');
        await bob.getByRole('button', { name: 'Quick Join', exact: true }).click();
        await expect(activeArena(bob)).toContainText(arena);
        const entryPanel = bob.getByRole('region', { name: 'Shared room entry', exact: true });
        await expect(entryPanel).toContainText('Entered ');

        await network.disconnect();
        await expect(bob.getByText('Rejoining arena...', { exact: true })).toBeVisible();
        await expect(entryPanel).toContainText('Still trying to connect you', { timeout: 1_000 });
        await expect(entryPanel).not.toContainText('Entered ');

        await network.reconnect();
        await expect(bob.getByText('Rejoining arena...', { exact: true })).toHaveCount(0);
        await expect(entryPanel).toContainText('Entered ');
        await expect(entryPanel).not.toContainText('Still trying to connect you');
        await expect(activeArena(bob)).toContainText(arena);
    }
);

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

/**
 * Moves the page's monotonic clock on at once, so its reading of the server's time is too old and the next use of it
 * ends the connection, while the page stays visible and online. A computer's sleep does this where the page's clock runs
 * on through it. The wall clock stays: the server did not sleep, so moving it would date the page's messages 10 minutes
 * ahead of the server.
 */
function installMonotonicSkip(skipMs: number): void {
    const readNativeMs = performance.now.bind(performance);
    let skippedMs = 0;
    performance.now = () => readNativeMs() + skippedMs;
    window.addEventListener('test-monotonic-skip', () => {
        skippedMs += skipMs;
    });
}

function roomSocketsSince(observations: readonly ArenaPlayObservation[], sinceEpochMs: number) {
    const since = observations.filter((entry) => entry.atEpochMs >= sinceEpochMs);
    return {
        opened: since.filter((entry) => entry.kind === 'socket-opened').length,
        closed: since.filter((entry) => entry.kind === 'socket-closed').length,
        closeReasons: since.flatMap((entry) => entry.kind === 'socket-closed-by-page' ? [entry.reason] : [])
    };
}

function readReturnEpochMs(observations: readonly ArenaPlayObservation[], sinceEpochMs: number): number {
    const opened = observations.find((entry) => entry.kind === 'socket-opened' && entry.atEpochMs >= sinceEpochMs);
    if (!opened) {
        throw new Error('The page opened no new room socket.');
    }
    return opened.atEpochMs;
}

function lanesOpenedSince(observed: readonly ArenaPlayObservation[], sinceEpochMs: number): readonly string[] {
    const lanes = observed.flatMap((entry) =>
        entry.kind === 'lane-open' && entry.atEpochMs >= sinceEpochMs && GAME_LANE_LABELS.includes(entry.lane)
            ? [entry.lane]
            : []
    );
    return [...new Set(lanes)].sort();
}

/**
 * The poses the player's page sent over the game's input lane after that lane opened again. The lane carries no
 * WebSocket frame, and a pose from before the return came over the channel that closed, so neither counts here. One
 * such pose shows that input gets through again; it does not show that the play goes on.
 */
function posesOverReopenedLane(
    observed: readonly ArenaPlayObservation[],
    username: string,
    returnedAtEpochMs: number
): readonly number[] {
    const reopenedAt = observed.findIndex((entry) =>
        entry.kind === 'lane-open' && entry.lane === INPUT_LANE_LABEL && entry.atEpochMs >= returnedAtEpochMs
    );
    return reopenedAt < 0 ? [] : posesFrom(observed.slice(reopenedAt), username, 'player')
        .filter((pose) => pose.carrier === INPUT_LANE_LABEL)
        .map((pose) => pose.sentAtEpochMs);
}

function posesFrom(
    observed: readonly ArenaPlayObservation[],
    username: string,
    from: ObservedPose['from']
): readonly ObservedPose[] {
    return observed.filter((entry): entry is ObservedPose =>
        entry.kind === 'pose' && entry.username === username && entry.from === from
    );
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
