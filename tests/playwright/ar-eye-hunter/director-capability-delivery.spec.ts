import { expect, test, type Page } from '@playwright/test';

import { installLiveRtcFault } from '../dropworks/live-rtc-trial.ts';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import { appointArenaDirector, signInRoomPlayer } from '../room-player-journey.ts';
import { DirectorShotArrivals } from './director-shot-arrivals.ts';

test('manual director appointment shows capability transport evidence', async ({ page }, testInfo) => {
    test.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local API-v1 memory fixture on port 8080.');
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/');
    await expect(page.getByRole('main')).toBeVisible();
    const operations = page.getByRole('region', { name: 'Arena operations' });
    const openOperations = page.getByRole('button', { name: 'Ops', exact: true });
    if (await openOperations.isVisible()) {
        await openOperations.click();
    }
    await operations.getByLabel('Username', { exact: true }).fill('alice');
    await operations.getByLabel('Password', { exact: true }).fill('secret');
    await operations.getByRole('button', { name: 'Enter Arena', exact: true }).click();
    const createArena = operations.getByRole('button', { name: 'New Arena', exact: true });
    await expect(createArena).toBeVisible();
    await createArena.click();
    await expect(operations.getByRole('region', { name: 'Shared room entry' })).toContainText('Entered ');
    const closeOperations = page.getByRole('button', { name: 'Close Ops', exact: true });
    if (await closeOperations.isVisible()) {
        await closeOperations.click();
    }
    await page.getByRole('button', { name: 'Diag', exact: true }).click();
    const diagnostics = page.getByRole('complementary', { name: 'Arena diagnostics' });
    const retryResponse = page.waitForResponse((response) =>
        response.request().method() === 'POST' && response.url().includes('/director/appoint/requests/')
    );
    await diagnostics.getByRole('button', { name: 'Retry appoint', exact: true }).click();
    expect((await retryResponse).status()).toBe(200);
    const attempt = diagnostics.locator('.diagnostics-row').filter({ has: page.getByText('Attempt', { exact: true }) });
    await expect(attempt).toContainText('manual succeeded');
    const delivery = diagnostics.locator('.diagnostics-row').filter({
        has: page.getByText('Capability delivery', { exact: true })
    });
    await expect(delivery).toContainText('transport accepted (hop)');
    await page.screenshot({ path: testInfo.outputPath('capability-delivery.png'), fullPage: true });
    await diagnostics.getByText('JSON', { exact: true }).click();
    expect(JSON.parse(await diagnostics.locator('pre').innerText())).toMatchObject({
        directorAttempt: {
            source: 'manual',
            status: 'succeeded',
            capabilityDelivery: { state: 'confirmed', evidence: 'transport-accepted' }
        },
        transport: { ws: { readyState: 'open' } }
    });
    expect(errors).toEqual([]);
    await diagnostics.getByText('JSON', { exact: true }).click();
});

test('copies the displayed diagnostics JSON and resets the copy state when reopened', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    await page.getByRole('button', { name: 'Diag', exact: true }).click();
    const diagnostics = page.getByRole('complementary', { name: 'Arena diagnostics' });
    await diagnostics.getByText('JSON', { exact: true }).click();
    const displayed = await diagnostics.locator('pre').innerText();
    await diagnostics.getByRole('button', { name: 'Copy JSON', exact: true }).click();
    await expect(diagnostics.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(JSON.parse(copied)).toEqual(JSON.parse(displayed));
    await diagnostics.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Diag', exact: true }).click();
    await diagnostics.getByText('JSON', { exact: true }).click();
    await expect(diagnostics.getByRole('button', { name: 'Copy JSON', exact: true })).toBeVisible();
});

roomBrowserTest(
    'a guest is shown the director\'s shots in the order they were fired when RTC gives way to the WebSocket',
    async ({ page: alice, guest: bob }) => {
        roomBrowserTest.setTimeout(240_000);
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local API-v1 memory fixture.');
        await alice.addInitScript(installLiveRtcFault, false);
        const arrivals = await DirectorShotArrivals.observe(bob);
        await enterDirectedArena(alice, bob);
        await bob.getByRole('button', { name: 'Diag', exact: true }).click();
        const shownShots = bob.getByRole('complementary', { name: 'Arena diagnostics' }).locator('.diagnostics-row')
            .filter({ has: bob.getByText('Shots', { exact: true }) }).locator('strong');

        await expect(async () => {
            await fireShot(alice);
            await expect.poll(async () => (await arrivals.read()).at(-1)?.carrier, {
                message: 'a director shot reaches the guest over RTC while RTC is up'
            }).toBe('rtc');
        }).toPass({ timeout: 60_000 });

        // The network delivers one shot behind the one fired after it. A retry fires a fresh pair: an overtaken shot
        // that arrives past its lifetime is dropped for its age, which says nothing of its order.
        await expect(async () => {
            const earlier = (await arrivals.read()).length;
            await arrivals.overtakeNextRtcShot();
            await fireShot(alice);
            await fireShot(alice);
            await expect.poll(async () => (await arrivals.read()).length).toBe(earlier + 2);
            expect((await arrivals.read()).at(-1)?.remainingMs, 'the overtaken shot arrives within its lifetime')
                .toBeGreaterThan(0);
        }).toPass({ timeout: 90_000 });

        await alice.evaluate(() => window.__dropworksLiveRtcFault.block());
        for (let fallbackShot = 0; fallbackShot < 2; fallbackShot += 1) {
            const earlier = (await arrivals.read()).length;
            await fireShot(alice);
            await expect.poll(async () => (await arrivals.read()).slice(earlier).map(({ carrier }) => carrier), {
                message: 'a director shot fired after RTC is blocked reaches the guest over the WebSocket'
            }).toEqual(['ws']);
        }

        const received = await arrivals.read();
        const inOrder = received.filter((shot, index) =>
            received.slice(0, index).every((earlier) => earlier.shotSeq < shot.shotSeq)
        );
        expect(inOrder.length, 'a shot was overtaken').toBeLessThan(received.length);
        expect(inOrder.slice(-3).map(({ carrier }) => carrier)).toEqual(['rtc', 'ws', 'ws']);
        await expect(shownShots, 'the guest is shown every shot that kept its order, and no overtaken one')
            .toHaveText(String(inOrder.length));
        const stamps = received.toSorted((left, right) => left.shotSeq - right.shotSeq)
            .map(({ edgeOrder }) => edgeOrder);
        expect([...new Set(stamps.map((stamp) => stamp?.stream))], 'the shots of both carriers state one stream')
            .toEqual([expect.any(String)]);
        const positions = stamps.map((stamp) => stamp?.position ?? Number.NaN);
        expect(positions, 'the shots state rising positions in the order they were fired')
            .toEqual([...new Set(positions)].toSorted((left, right) => left - right));
    }
);

async function enterDirectedArena(director: Page, guest: Page): Promise<void> {
    await Promise.all([signInRoomPlayer(director, 'alice', 'arena'), signInRoomPlayer(guest, 'bob', 'arena')]);
    const directorOperations = director.getByRole('region', { name: 'Arena operations', exact: true });
    const guestOperations = guest.getByRole('region', { name: 'Arena operations', exact: true });
    await directorOperations.getByRole('button', { name: 'New Arena', exact: true }).click();
    await expect(directorOperations.locator('.room-row.active')).toBeVisible();
    await guestOperations.getByRole('button', { name: 'Quick Join', exact: true }).click();
    await expect(guestOperations.getByRole('status').filter({ hasText: /^Joined arena\.$/ })).toBeVisible();
    await appointArenaDirector(directorOperations);
    await expect(guestOperations.locator('.match-panel strong')).toHaveText('infinite');
}

/**
 * A click of the mouse alone: on a software-rendered page a locator's click waits seconds for a settled frame, longer
 * than a shot lives. The pause outlasts the weapon's cooldown.
 */
async function fireShot(player: Page): Promise<void> {
    await player.mouse.click(400, 200);
    await player.waitForTimeout(250);
}
