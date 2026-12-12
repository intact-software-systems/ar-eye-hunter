import { expect, test } from '@playwright/test';
import { button, picture, place } from './studio-controls.ts';
test('try, go back, keep and undo', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Try the trout').click();
    await place(page);
    await picture(page, 'abilities');
    await button(page, 'Drive').click();
    await button(page, 'Try Drive').click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await picture(page, 'testing');
    await button(page, 'Back').click();
    await button(page, 'Try Drive').click();
    await button(page, 'Keep ability').click();
    await expect(button(page, 'Drive')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Undo').click();
    await expect(button(page, 'Drive')).toHaveAttribute('aria-pressed', 'false');
});
