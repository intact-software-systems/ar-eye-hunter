import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('a full cart waits for me and the next shell takes its turn', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Build', 'Landmarks', 'Village', 'Add shell factory', 'Enter world']) {
        await button(page, name).click();
    }
    await button(page, 'Link factory').click();
    const send = button(page, 'Send cart');
    for (const size of ['Small', 'Large', 'Small']) {
        await expect(page.getByText(size + ' · Cart full')).toBeVisible({ timeout: 45000 });
        await expect(send).toBeInViewport({ ratio: 1 });
        await picture(page, size);
        await send.click();
        await expect(send).toBeHidden();
    }
});
