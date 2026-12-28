import { expect, test, type Page } from '@playwright/test';

import { button, drawSquare, picture } from './studio-controls.ts';

async function arrive(page: Page) {
    await drawSquare(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Bring to life').click();
    await button(page, 'Step ashore in new Archipelago').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await expect(button(page, 'Make it hop')).toBeInViewport({ ratio: 1, timeout: 3000 });
}

test('my drawing answers a tap or button without sound or motion on the first visit', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await arrive(page);
    await picture(page, 'hop-invitation');
    const { width, height } = page.viewportSize()!;
    if (test.info().project.use.hasTouch) {
        await page.touchscreen.tap(width / 2, height / 2);
    }
    else {
        await page.mouse.click(width / 2, height / 2);
    }
    await expect(page.getByText('Hop! 1')).toBeVisible();
    await button(page, 'Make it hop').click();
    await expect(page.getByText('Hop! 2')).toBeVisible();
    await picture(page, 'hop-response');
    await button(page, 'Dismiss hop').click();
    await expect(button(page, 'Make it hop')).toBeHidden();
    await button(page, 'Edit world').click();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await expect(button(page, 'Make it hop')).toBeHidden();
});

test('walking away leaves free play open without accepting the invitation', async ({ page }) => {
    await arrive(page);
    await page.keyboard.down('s');
    await expect(button(page, 'Make it hop')).toBeHidden({ timeout: 7000 });
    await page.keyboard.up('s');
    await button(page, 'Edit world').click();
    await expect(button(page, 'Enter world')).toBeVisible();
});
