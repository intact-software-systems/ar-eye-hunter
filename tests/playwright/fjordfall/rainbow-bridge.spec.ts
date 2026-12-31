import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    place
} from './studio-controls.ts';

test('try a rainbow bridge and stop it only after reaching the opposite bank', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'World effect').click();
    await button(page, 'Rainbow bridge').click();
    await button(page, 'Try World effect').click();

    const start = button(page, 'Start Rainbow bridge');
    await expect(start).toBeEnabled();
    await start.click();
    const stop = button(page, 'Stop Rainbow bridge');
    await expect(stop).toBeEnabled();
    await page.keyboard.down('w');
    try {
        await expect(stop).toBeDisabled({ timeout: 15000 });
        await picture(page, 'crossing');
        await expect(stop).toBeEnabled({ timeout: 30000 });
    }
    finally {
        await page.keyboard.up('w');
    }

    await stop.click();
    await expect(stop).toBeHidden();
    await expect(button(page, 'Back')).toBeVisible();
});
