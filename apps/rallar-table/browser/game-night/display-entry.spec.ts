import { expect, test } from '@playwright/test';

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
