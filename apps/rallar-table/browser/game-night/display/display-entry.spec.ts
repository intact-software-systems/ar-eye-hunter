import { expect, test } from '@playwright/test';

import { createGameNight } from '../guest-lobby.ts';
import { pairDisplay } from '../pair-display.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });

test('a TV can enter fullscreen, reload its pairing screen and return to the library', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Show on TV' }).click();
    const code = page.getByRole('region', { name: 'Display code' });
    await expect(code).toHaveText(/^\d{6}$/);
    const pending = await code.innerText();
    await page.reload();
    await expect(code).toHaveText(pending);
    await expect(page.getByRole('button', { name: /Resume Game Night|Host Game Night/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Fullscreen' }).click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await expect(page.getByRole('button', { name: 'Exit display' })).toBeInViewport();
    await page.getByRole('button', { name: 'Exit display' }).click();
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
    expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
});

for (const restriction of ['denied', 'full']) {
    test(
        'a TV with ' + restriction + ' session storage can pair, disconnect and exit',
        async ({ browser, page: host }) => {
            test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');
            await createGameNight(host);
            const tv = await browser.newPage();
            await tv.addInitScript((restriction) => {
                if (restriction === 'denied') {
                    Object.defineProperty(window, 'sessionStorage', {
                        get() {
                            throw new DOMException('Storage denied', 'SecurityError');
                        }
                    });
                }
                else {
                    const write = Storage.prototype.setItem;
                    Storage.prototype.setItem = function (key, value) {
                        if (this === window.sessionStorage) {
                            throw new DOMException('Storage full', 'QuotaExceededError');
                        }
                        write.call(this, key, value);
                    };
                }
            }, restriction);
            await pairDisplay(tv, host);
            await host.getByRole('button', { name: 'Disconnect TV' }).click();
            await expect(tv.getByText('Display disconnected')).toBeVisible();
            await tv.getByRole('button', { name: 'Exit display' }).click();
            await expect(tv.getByRole('heading', { name: 'Game library' })).toBeVisible();
            await tv.close();
        }
    );
}
