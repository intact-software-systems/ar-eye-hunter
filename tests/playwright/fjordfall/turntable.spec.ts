import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('turn a single saved drawing offline, choose lighting and keep a private portrait', async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    for (
        const action of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Home screen',
            'My library',
            'Keep as version'
        ]
    ) {
        await button(page, action).click();
    }
    await context.setOffline(true);
    const show = button(page, 'Turntable');
    await expect(show).toBeVisible({ timeout: 2500 });
    await show.click();
    const angle = page.getByLabel('Portrait angle');
    await expect(angle).toHaveValue('0');
    await button(page, 'Spin').click();
    await expect(angle).not.toHaveValue('0');
    await button(page, 'Pause spin').click();
    await angle.press('End');
    await expect(angle).toHaveValue('359');
    await page.getByLabel('Portrait light').selectOption('Night');
    await page.getByLabel('Portrait background').selectOption('Sea');
    expect((await page.getByLabel('Portrait light').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await picture(page, 'portrait');
    await page.setViewportSize({ width: 480, height: 320 });
    const save = button(page, 'Keep portrait');
    await expect(save).toBeInViewport({ ratio: 1 });
    await picture(page, 'landscape');
    await save.click();
    await expect(page.getByText('Portrait saved on this device.')).toBeVisible();
    await button(page, 'Save to album').click();
    await expect(page.getByText('Postcard saved on this device.')).toBeVisible();
    await button(page, 'Back to editing').click();
    await button(page, 'Back to library').click();
    await expect(show).toBeFocused();
    await page.reload();
    await button(page, 'My library').click();
    await expect(page.getByAltText('Saved portrait')).toBeVisible();
    await show.click();
    await expect(angle).toHaveValue('359');
    await expect(page.getByLabel('Portrait background')).toHaveValue('Sea');
    await button(page, 'Back to library').click();
    await button(page, 'Copies, gifts & files').click();
    await button(page, 'Make a gift').click();
    await button(page, 'Cancel').click();
    await expect(show).toBeVisible();
});
