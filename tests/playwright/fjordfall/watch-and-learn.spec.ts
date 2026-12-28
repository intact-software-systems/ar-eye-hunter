import { expect, test } from '@playwright/test';
import { button, drawBoot } from './studio-controls.ts';

test('a demonstration only enters the trick book when accepted', async ({ page }) => {
    await page.goto('/');
    async function tap(...labels: string[]) {
        for (const label of labels) {
            await button(page, label).click();
        }
    }
    await tap('Start drawing', 'Draw mine');
    await drawBoot(page);
    await tap('Make 3D', 'Bring to life', 'Make a friend', 'Here · Fjordfall', 'Play menu', 'Wave', 'My companion');
    await expect(button(page, 'Remember Wave')).toBeVisible({ timeout: 2500 });
    await tap('Skip lesson', 'Close', 'Play menu', 'Celebrate', 'My companion');
    await expect(button(page, 'Remember Wave')).toHaveCount(0);
    await tap('Remember Celebrate', 'Tricks');
    await expect(button(page, 'Forget Celebrate')).toBeVisible();
    await expect(button(page, 'Forget Wave')).toHaveCount(0);
});
