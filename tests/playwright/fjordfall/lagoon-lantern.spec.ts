import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { button } from './studio-controls.ts';

const beacon = /\/assets\/atlas-beacon\.[^/]+\.glb$/;

test('the lantern core loads from the installed game after an offline restart', async ({ page, context }) => {
    await page.goto('/');
    await expect(button(page, 'Explore lagoon')).toBeVisible();
    await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active))
        .toBe(true);
    await page.close();

    await context.setOffline(true);
    const game = await context.newPage();
    await game.goto('/');
    await button(game, 'Settings').click();
    await game.getByLabel('Graphics quality').selectOption('High');
    await button(game, 'Close').click();
    const [core] = await Promise.all([
        game.waitForResponse(beacon, { timeout: 10000 }),
        button(game, 'Explore lagoon').click()
    ]);
    expect(core.ok()).toBe(true);
    expect((await core.body()).toString('ascii', 0, 4)).toBe('glTF');
    await expectLanternVisit(game);
    await button(game, 'Follow fish').click();
    await expect(button(game, 'Feed fish')).toBeVisible();
});

test.describe('lagoon on an unreliable connection', () => {
    test.use({ serviceWorkers: 'block' });
    test('the Medium detail lamp still responds if the model cannot load', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        let intercepted = false;
        await page.route(beacon, async (route) => {
            await route.abort('failed');
            intercepted = true;
        });
        await page.goto('/');
        await button(page, 'Settings').click();
        await page.getByLabel('Graphics quality').selectOption('Medium');
        await button(page, 'Close').click();
        await button(page, 'Explore lagoon').click();
        await expect.poll(() => intercepted).toBe(true);
        await expectLanternVisit(page);
        await button(page, 'Back home').click();
        await expect(button(page, 'Continue')).toHaveCount(0);
    });

    test('Low responds on both visits without fetching a beacon', async ({ page }) => {
        const requests: string[] = [];
        page.on('request', (request) => {
            if (beacon.test(request.url())) {
                requests.push(request.url());
            }
        });
        await page.goto('/');
        await button(page, 'Settings').click();
        await page.getByLabel('Graphics quality').selectOption('Low');
        await button(page, 'Close').click();
        await button(page, 'Explore lagoon').click();
        await expectLanternVisit(page);
        expect(requests).toEqual([]);
    });

    test('a slow lantern cannot hold the player in the lagoon or reopen it after exit', async ({ page }) => {
        const faults: string[] = [];
        page.on('pageerror', (error) => faults.push(error.message));
        const release = Promise.withResolvers<void>();
        await page.route(beacon, async (route) => {
            await release.promise;
            await route.continue();
        });
        await page.goto('/');
        await button(page, 'Settings').click();
        await page.getByLabel('Graphics quality').selectOption('Medium');
        await button(page, 'Close').click();
        const [request] = await Promise.all([
            page.waitForRequest(beacon, { timeout: 10000 }),
            button(page, 'Explore lagoon').click()
        ]);
        try {
            await button(page, 'Become fish').click();
            await expect(button(page, 'Dive')).toBeVisible();
            await button(page, 'Back home').click();
        }
        finally {
            release.resolve();
        }
        await request.response();
        await button(page, 'Start drawing').click();
        await expect(button(page, 'Try the trout')).toBeVisible();
        expect(faults).toEqual([]);
    });
});

async function expectLanternVisit(page: Page) {
    // The autonomous return takes nearly twelve simulation seconds at five ticks per frame at most.
    const software = test.info().project.name !== 'phone';
    if (software) {
        test.setTimeout(150000);
    }
    const lit = page.getByRole('status', { name: 'Shore lantern' }).filter({ hasText: /Lantern lit/i });
    await expect(lit).toBeVisible({ timeout: software ? 45000 : 15000 });
    await expect(lit).toBeHidden({ timeout: software ? 30000 : 15000 });
    await expect(lit).toBeVisible({ timeout: software ? 60000 : 20000 });
}

test('the compact landscape notice stays between the controls while following and steering', async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 360 });
    await page.goto('/');
    await button(page, 'Explore lagoon').click();
    const notice = page.getByRole('status', { name: 'Shore lantern' });
    for (const [mode, action] of [['Follow fish', 'Feed fish'], ['Become fish', 'Follow fish']]) {
        await button(page, mode).click();
        await expect(notice).toHaveText('Lantern lit', { timeout: 15000 });
        const mute = (await button(page, 'Mute').boundingBox())!;
        const lit = (await notice.boundingBox())!;
        const swim = (await button(page, action).boundingBox())!;
        expect(lit.x).toBeGreaterThan(mute.x + mute.width);
        expect(lit.x + lit.width).toBeLessThan(swim.x);
    }
});
