import { expect, test } from '@playwright/test';

import { button } from './studio-controls.ts';

test('choose a full postcard after turning the phone without hunting for nested scrollers', async ({ page }) => {
    await page.goto('/');
    for (
        const name of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'More tools',
            'Pose',
            'Save to album',
            'Back to editing',
            'Back to drawing',
            'Home screen',
            'My view of home'
        ]
    ) {
        await button(page, name).click();
    }
    const postcard = button(page, 'Postcard 1');
    for (const [width, height] of [[480, 320], [568, 320], [844, 390], [390, 844], [320, 568]]) {
        await page.setViewportSize({ width, height });
        for (const choice of [button(page, 'Automatic'), postcard]) {
            await choice.scrollIntoViewIfNeeded();
            await expect(choice).toBeInViewport({ ratio: .99, timeout: 1500 });
            await expect(button(page, 'Close')).toBeInViewport({ ratio: 1 });
            await expect(button(page, 'Use on Continue')).toBeInViewport({ ratio: 1 });
        }
    }
    await postcard.click();
    await button(page, 'Use on Continue').click();
    // Continue shows the unfinished drawing first. The chosen postcard stays the cover of the world.
    await expect(button(page, 'Continue').getByAltText('Home portrait')).toHaveCount(0);
    await button(page, 'My view of home').click();
    await expect(postcard).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Close').click();
    await expect(button(page, 'My view of home')).toHaveText('Cover');
});
