import { expect, type Locator, type Page } from '@playwright/test';
import { roomBrowserTest, setDeviceClockAhead } from '../room-browser-fixture.ts';
import { appointArenaDirector, signInRoomPlayer } from '../room-player-journey.ts';
import { enterDirectedArena } from './enter-directed-arena.ts';

const COUNTED_HITS = 3;

// The director's heartbeat lasts 10 s of server time, so a device further ahead than that saw each one as expired.
roomBrowserTest(
    'a director whose device clock is 11 s fast runs the arena for its room',
    async ({ page: host, guest }) => {
        await setDeviceClockAhead(host, 11_000);
        await signInRoomPlayer(host, 'alice', 'arena');
        await signInRoomPlayer(guest, 'bob', 'arena');
        await host.getByRole('button', { name: 'New Arena', exact: true }).click();
        const arena = host.locator('.room-row.active');
        await expect(arena).toHaveAttribute('data-room-id', /.+/);
        const roomId = (await arena.getAttribute('data-room-id'))!;
        await guest.getByRole('button', { name: 'Quick Join', exact: true }).click();
        await expect(guest.locator('.room-row.active')).toHaveAttribute('data-room-id', roomId);

        await appointArenaDirector(host);

        await expect(guest.getByLabel('AR Eye Hunter gameplay canvas', { exact: true }))
            .toHaveAttribute('data-arena-wave-phase', 'active', { timeout: 30_000 });
    }
);

// The host directs. Every deadline of the match is dated by one page and read by the other, 20 s apart by their devices.
roomBrowserTest(
    'two players share one match while the host\'s device clock is 10 s ahead and the guest\'s 10 s behind',
    async ({ page: host, guest }) => {
        await setDeviceClockAhead(host, 10_000);
        await setDeviceClockAhead(guest, -10_000);
        await enterDirectedArena(host, guest);
        await expect(host.locator('.peer-chip')).toHaveCount(1, { timeout: 60_000 });
        await expect(guest.locator('.peer-chip')).toHaveCount(1, { timeout: 60_000 });

        await roomBrowserTest.step('the director counts the hits of the guest', async () => {
            // Both players start on one spot and look the same way, so a step forward is into the other's line of fire.
            await keepViewStill(guest);
            await walk(host, 'KeyW', 1_000);
            const hits = await readCanvasCount(host, 'data-arena-accepted-hit-count');
            // A software-rendered page may take some seconds for each shot.
            await expect(async () => {
                await fireShot(guest);
                expect(await readCanvasCount(host, 'data-arena-accepted-hit-count') - hits).toBeGreaterThanOrEqual(
                    COUNTED_HITS
                );
            }).toPass({ timeout: 60_000 });
        });

        await roomBrowserTest.step('both pages count the match down together', async () => {
            await host.getByRole('button', { name: '3m', exact: true }).click();
            // Each page rounds up and shows its count in its own time.
            await expect(async () => {
                const [hostLeft, guestLeft] = await Promise.all([readSecondsLeft(host), readSecondsLeft(guest)]);
                expect(hostLeft).toBeGreaterThan(150);
                expect(Math.abs(guestLeft - hostLeft)).toBeLessThanOrEqual(3);
            }).toPass({ timeout: 25_000 });
        });
    }
);

function getArenaCanvas(page: Page): Locator {
    return page.getByLabel('AR Eye Hunter gameplay canvas', { exact: true });
}

async function readCanvasCount(page: Page, attribute: string): Promise<number> {
    return Number(await getArenaCanvas(page).getAttribute(attribute));
}

/** The seconds the match has left by the page, or NaN while it shows none. */
async function readSecondsLeft(page: Page): Promise<number> {
    const [, minutes, seconds] = /^(\d+):(\d\d)$/.exec(await page.locator('[data-stat="Match"] strong').innerText()) ??
        [];
    return Number(minutes) * 60 + Number(seconds);
}

async function walk(page: Page, key: string, durationMs: number): Promise<void> {
    await getArenaCanvas(page).focus();
    await page.keyboard.down(key);
    await page.waitForTimeout(durationMs);
    await page.keyboard.up(key);
}

async function fireShot(page: Page): Promise<void> {
    await getArenaCanvas(page).click({ position: { x: 640, y: 360 }, force: true });
}

/**
 * Keeps the page's aim where the test left it: a shot locks the pointer, and Playwright's headless shell then sends a
 * pointer move of its own, which turns the view away for good if the page already holds the lock when it arrives.
 */
async function keepViewStill(page: Page): Promise<void> {
    await getArenaCanvas(page).evaluate((canvas) => {
        canvas.requestPointerLock = async () => undefined;
    });
}
