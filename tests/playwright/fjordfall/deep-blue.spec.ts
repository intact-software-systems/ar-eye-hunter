import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('steer a drawing underwater and collect the pearl offline', async ({ page, context, hasTouch }) => {
    await page.goto('/');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    for (const name of ['Choose world', 'Adventures', 'The Deep Blue']) {
        await button(page, name).click();
    }
    if (hasTouch) {
        await button(page, 'Use starter').click();
    }
    else {
        await button(page, 'Draw something new').click();
        await page.getByLabel('New drawing blocks').click();
        await button(page, 'Use drawing').click();
    }
    await button(page, 'Start adventure').click();
    await expect(page.getByText('Quest 0 / 2 · Collect Pearl')).toBeVisible();
    await expect(button(page, hasTouch ? 'Exit Submarine' : 'Exit My ride')).toBeVisible();
    await picture(page, 'submarine');
    if (hasTouch) {
        await button(page, 'Gas').hover();
        await page.mouse.down();
    }
    else {
        await page.keyboard.down('w');
    }
    try {
        await expect(page.getByText('Quest 1 / 2 · Reach Bell via kelp left or coral right')).toBeVisible({
            timeout: 16000
        });
    }
    finally {
        if (hasTouch) {
            await page.mouse.up();
        }
        else {
            await page.keyboard.up('w');
        }
    }
    await picture(page, 'pearl');
});
