import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('Worlds and Design keep the selected list and design through both Back actions', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Home screen', 'Choose world']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Worlds')).toBeInViewport({ ratio: 1, timeout: 1500 });
    await button(page, 'Worlds').click();
    await button(page, 'My worlds').click();
    await button(page, 'Design your world').click();
    const landscape = page.getByLabel('Landscape type');
    await landscape.selectOption('Highlands');
    await picture(page, 'design');
    expect((await page.getByLabel('Landscape preview').boundingBox())?.height).toBeGreaterThan(90);
    await button(page, 'Back to worlds').click();
    await expect(button(page, 'My worlds')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Design your world')).toBeFocused();
    await button(page, 'Design your world').click();
    await expect(landscape).toHaveValue('Highlands');
    await page.goBack();
    await expect(button(page, 'My worlds')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Back to featured').click();
    await expect(button(page, 'Rescue in a car')).toBeVisible();
    await button(page, 'My island').click();
    await button(page, 'Back').click();
    await expect(button(page, 'My island')).toBeFocused();
    await button(page, 'My island').click();
    await page.goBack();
    await expect(button(page, 'My island')).toBeFocused();
    await button(page, 'Close').click();
    await expect(button(page, 'Choose world')).toBeFocused();
});

test('browser back restores the place in the chooser when leaving Design', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Worlds').click();
    await expect(button(page, 'Close')).toBeInViewport({ ratio: 1 });
    await picture(page, 'worlds');
    const blank = button(page, 'Blank world');
    await expect(blank).not.toBeInViewport({ ratio: 1 });
    await blank.scrollIntoViewIfNeeded();
    await button(page, 'Design your world').click();
    await expect(button(page, 'Back to worlds')).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Close')).toBeInViewport({ ratio: 1 });
    await button(page, 'My templates').click();
    await page.goBack();
    await expect(button(page, 'My templates')).toBeFocused();
    await page.goBack();
    await expect(blank).toBeInViewport({ ratio: 1 });
});
