import { expect, test } from '@playwright/test';

test('a keyboard visitor can read the recipe and inspect the published evidence without scripts', async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Read the recipe' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Connect two browsers' })).toBeVisible();
    await page.getByRole('link', { name: 'Inspect source' }).click();
    await expect(page).toHaveURL(/\/connect\/#source$/);
    await expect(page.getByLabel('TypeScript channel configuration')).toContainText('room<Pose>');
    await page.getByRole('link', { name: 'Verify behavior' }).click();
    await expect(page.getByLabel('Test commands')).toBeInViewport();
    await page.reload();
    await expect(page.getByLabel('Test commands')).toContainText('room-session-live-channel.test.ts');
});

test('source links resolve locally on a phone and unknown pages return 404', async ({ page, request }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    for (const route of ['/', '/connect/']) {
        await page.goto(route);
        const links = await page.locator('a').evaluateAll((anchors) =>
            anchors.map((anchor) => anchor.getAttribute('href'))
        );
        for (const link of links) {
            if (!link) {
                throw new Error('Missing link');
            }
            const target = new URL(link, new URL(route, page.url()));
            expect(target.origin).toBe(new URL(page.url()).origin);
            await page.goto(target.href);
            await expect(page.locator(target.hash || 'h1')).toHaveCount(1);
        }
    }
    expect((await request.get('/connect/unknown/')).status()).toBe(404);
});
