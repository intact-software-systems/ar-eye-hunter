import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('compare my first drawing, an earlier version and today before restoring a copy', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (
        const action of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Home screen',
            'My library',
            'Keep as version',
            'Save next version'
        ]
    ) {
        await button(page, action).click();
    }
    await expect(page.getByText('2 versions')).toBeVisible();
    await button(page, 'Save next version').click();
    await expect(page.getByText('3 versions')).toBeVisible();
    await page.getByLabel('Past version').selectOption({ index: 1 });
    const comparison = page.getByRole('group', { name: 'Then and now' });
    await expect(comparison).toBeVisible({ timeout: 2000 });
    await comparison.scrollIntoViewIfNeeded();
    await expect(comparison.locator('svg')).toHaveCount(3);
    await expect(comparison.getByText('Version 2')).toBeInViewport({ ratio: 1 });
    await picture(page, 'then-and-now');
    await button(page, 'Restore as new version').click();
    await expect(page.getByText('4 versions')).toBeVisible();
    await expect(comparison).toHaveCount(0);
    await page.getByLabel('Past version').selectOption({ index: 1 });
    await expect(comparison.getByText('Version 3')).toBeVisible();
});
