import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('a full cart waits for me and the next shell takes its turn', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Build', 'Landmarks']) {
        await button(page, name).click();
    }
    const pictures = [];
    for (const name of ['Add workshop', 'Add delivery line', 'Add shell factory']) {
        const card = button(page, name);
        await expect(card).toBeInViewport({ ratio: 1, timeout: 1500 });
        pictures.push(await card.locator('svg').innerHTML());
    }
    expect(new Set(pictures).size).toBe(3);
    await picture(page, 'machine-gallery');
    await button(page, 'Add shell factory').click();
    await button(page, 'Enter world').click();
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
