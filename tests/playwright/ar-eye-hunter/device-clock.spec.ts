import { expect, type Locator, type Page } from '@playwright/test';
import { roomBrowserTest, setDeviceClockAhead } from '../room-browser-fixture.ts';
import { appointArenaDirector, signInRoomPlayer } from '../room-player-journey.ts';
import { ArenaPickupWalk } from './arena-pickup-walk.ts';
import { ArenaStatusRecorder } from './arena-status-recorder.ts';
import { enterDirectedArena } from './enter-directed-arena.ts';

const SHOTS = 10;
/** A player who is shot down is out for `PLAYER_RESPAWN_MS` (1.65 s); a page may show it a few frames late. */
const TIME_OUT_MS = { shortest: 700, longest: 3_000 };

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

// The host directs. Every deadline of the match is dated by one page and read by the other.
for (
    const { wrong, aheadMs } of [
        { wrong: 'guest', aheadMs: 10_000 },
        { wrong: 'guest', aheadMs: -10_000 },
        { wrong: 'host', aheadMs: -10_000 }
    ] as const
) {
    roomBrowserTest(
        `two players share one match while the ${wrong}'s device clock is ${aheadMs} ms ahead`,
        async ({ page: host, guest }) => {
            // The guest crosses up to the whole software-rendered arena on foot before a pickup lies under it.
            roomBrowserTest.setTimeout(300_000);
            await setDeviceClockAhead(wrong === 'host' ? host : guest, aheadMs);
            const [hostStatus, guestStatus, pickupWalk] = await Promise.all([
                ArenaStatusRecorder.observe(host),
                ArenaStatusRecorder.observe(guest),
                ArenaPickupWalk.observe(guest)
            ]);
            await enterDirectedArena(host, guest);
            await expect(host.locator('.peer-chip')).toHaveCount(1, { timeout: 60_000 });
            await expect(guest.locator('.peer-chip')).toHaveCount(1, { timeout: 60_000 });

            await roomBrowserTest.step('the director counts the hits of the guest', async () => {
                // Both players start on one spot and look the same way, so a step forward is into the other's line of fire.
                await walk(host, 'KeyW', 1_000);
                const hits = await readCanvasCount(host, 'data-arena-accepted-hit-count');
                await fireShots(guest, SHOTS);
                await expect.poll(async () => await readCanvasCount(host, 'data-arena-accepted-hit-count') - hits)
                    .toBeGreaterThanOrEqual(SHOTS / 2);
            });

            await roomBrowserTest.step('both pages count the match down together', async () => {
                await host.getByRole('button', { name: '1m', exact: true }).click();
                await expect.poll(() => guestStatus.readSecondsLeft()).toBeDefined();
                const [hostLeft, guestLeft] = await Promise.all([
                    hostStatus.readSecondsLeft(),
                    guestStatus.readSecondsLeft()
                ]);
                expect(hostLeft).toBeGreaterThan(50);
                expect(Math.abs(guestLeft! - hostLeft!)).toBeLessThanOrEqual(1);
            });

            await roomBrowserTest.step('the guest who is shot down is out for the length of the rule', async () => {
                await walk(host, 'KeyS', 1_000);
                await walk(guest, 'KeyW', 1_500);
                // A software-rendered page fires about one shot a second.
                await expect(async () => {
                    await fireShots(host, SHOTS / 2);
                    expect(await guestStatus.hasTimedOut()).toBe(true);
                }).toPass({ timeout: 90_000 });
                await expect.poll(() => guestStatus.readTimeOutMs()).toBeGreaterThan(TIME_OUT_MS.shortest);
                expect(await guestStatus.readTimeOutMs()).toBeLessThan(TIME_OUT_MS.longest);
            });

            await roomBrowserTest.step(
                'the guest sees pickups for as long as they lie there, and takes one',
                async () => {
                    await guest.getByText('Stats', { exact: true }).click();
                    const weapon = guest.locator('.arena-details div')
                        .filter({ has: guest.getByText('Weapon', { exact: true }) }).locator('dd');
                    await focusArena(guest);
                    await pickupWalk.walkUntil(async () => await weapon.innerText() !== 'Pulse Rifle', 120_000);
                }
            );
        }
    );
}

function getArenaCanvas(page: Page): Locator {
    return page.getByLabel('AR Eye Hunter gameplay canvas', { exact: true });
}

async function readCanvasCount(page: Page, attribute: string): Promise<number> {
    return Number(await getArenaCanvas(page).getAttribute(attribute));
}

/** Movement keys act once the canvas, not a control, holds the focus. */
async function focusArena(page: Page): Promise<void> {
    await getArenaCanvas(page).click({ position: { x: 640, y: 200 }, force: true });
    await page.evaluate(() => document.exitPointerLock());
}

async function walk(page: Page, key: 'KeyW' | 'KeyS', durationMs: number): Promise<void> {
    await getArenaCanvas(page).focus();
    await page.keyboard.down(key);
    await page.waitForTimeout(durationMs);
    await page.keyboard.up(key);
}

async function fireShots(page: Page, shots: number): Promise<void> {
    for (let shot = 0; shot < shots; shot += 1) {
        await getArenaCanvas(page).click({ position: { x: 640, y: 360 }, force: true });
        await page.waitForTimeout(200);
    }
    // A page that holds the pointer sends every click to the arena.
    await page.evaluate(() => document.exitPointerLock());
}
