import { expect, test } from '@playwright/test';

for (const viewer of ['pose', 'route']) {
    test(viewer + ' offers Pause only when it can stop playback', async ({ page }) => {
        const scripts = Promise.withResolvers<void>();
        await page.route('**/*.js', async (route) => {
            await scripts.promise;
            await route.continue();
        });
        try {
            await page.goto('http://127.0.0.1:5718/' + viewer + '.html', { waitUntil: 'commit' });
            const play = page.locator('#play');
            await play.focus();
            await expect(play).not.toBeFocused({ timeout: 1000 });
        }
        finally {
            scripts.resolve();
        }
        await page.getByRole('button', { name: 'Pause' }).click();
        await expect(page.locator('#play')).toHaveText('Play');
    });
}
