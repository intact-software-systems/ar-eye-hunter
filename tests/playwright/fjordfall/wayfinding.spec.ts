import { expect, test } from '@playwright/test';

import { button } from './studio-controls.ts';

test('short lagoon keeps fish controls clear of sound', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await page.goto('/');
    await button(page, 'Explore lagoon').click();
    const follow = await button(page, 'Follow fish').boundingBox();
    const mute = await button(page, 'Mute').boundingBox();
    expect(follow!.y >= mute!.y + mute!.height || follow!.x >= mute!.x + mute!.width).toBe(true);
    await button(page, 'Follow fish').click();
    await button(page, 'Back home').click();
    await expect(button(page, 'Start drawing')).toBeVisible();
});

test('Settings section links stay above Graphics in both entrances', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await page.goto('/');
    for (const editor of [false, true]) {
        if (editor) {
            await button(page, 'Start drawing').click();
            await button(page, 'Worlds').click();
        }
        await button(page, 'Settings').click();
        const layout = button(page, 'Layout');
        await expect(layout).toBeInViewport({ ratio: 1, timeout: 2000 });
        await layout.click();
        await expect(button(page, 'Workspace layout')).toBeInViewport();
        await button(page, 'Close').click();
    }
});

test('phone editor names its destinations and opens the autosaved draft', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, name).click();
    }
    for (const [name, label] of [['Worlds', 'Worlds'], ['Explore world', 'Explore'], ['Help', 'Guide']]) {
        await expect(button(page, name).getByText(label, { exact: true })).toBeInViewport({ ratio: 1, timeout: 2000 });
    }
    await button(page, 'Saved').click();
    await expect(page.getByText('Working drafts', { exact: true })).toBeInViewport();
    await button(page, 'Go to save options').click();
    await expect(button(page, 'Save draft')).toBeInViewport();
});
