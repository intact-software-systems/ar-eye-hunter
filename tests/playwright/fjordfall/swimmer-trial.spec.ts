import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('try a swimmer in water and return to the same unfinished edit', async ({ page }) => {
    await page.goto('/');
    for (
        const action of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim now',
            'Return to shore',
            'Edit fish',
            'Test as is'
        ]
    ) {
        await button(page, action).click({ timeout: 4500 });
    }
    await picture(page, 'swim-trial');
    await expect(button(page, 'Dive')).toBeVisible({ timeout: 2000 });
    await button(page, 'Restart').click();
    await expect(button(page, 'Dive')).toBeVisible({ timeout: 2000 });
    await button(page, 'Back').click();
    await expect(button(page, 'Apply changes')).toBeVisible();
});
