import { expect, test } from '@playwright/test';

import { button, picture, place, worldFile } from './studio-controls.ts';

test('preview a flying trout and dismiss the experiment without disturbing the drawing', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await place(page);
    const original = await worldFile(page);
    await button(page, 'Close').click();
    const offer = button(page, 'What if it flew?');
    await offer.click({ timeout: 3000 });
    await expect(page.getByLabel('Fly preview')).toBeInViewport({ ratio: .98 });
    await button(page, 'Pause preview').click();
    await picture(page, 'try-flight');
    await button(page, 'Back to my drawing').click();
    await expect(offer).toBeFocused();
    await button(page, 'Dismiss experiment').click();
    await expect(offer).toHaveCount(0);
    await expect(button(page, 'Abilities')).toHaveAttribute('aria-pressed', 'true');
    expect((await worldFile(page)).world).toEqual(original.world);
});
