import { expect, test } from '@playwright/test';

import { button } from './studio-controls.ts';

test('read race results on short screens and return to the authored course', async ({ page }) => {
    await page.goto('/#studio');
    for (const step of ['Build', 'Games', 'Race']) {
        await button(page, step).click();
    }
    await page.getByLabel('Time limit').fill('120');
    await page.setViewportSize({ width: 480, height: 320 });
    await button(page, 'Enter world').click();
    await expect(page.getByText(/Pass the blue gates/)).toBeVisible();
    await page.keyboard.down('w');
    try {
        await expect(page.getByText(/solo won/)).toBeVisible({
            timeout: test.info().project.name === 'phone' ? 18000 : 45000
        });
    }
    finally {
        await page.keyboard.up('w');
    }

    const leaderboard = page.getByText('Leaderboard', { exact: true });
    await expect(leaderboard).toBeInViewport({ ratio: 1, timeout: 1200 });
    await leaderboard.click();
    await expect(page.getByText(/solo ·/)).toBeInViewport({ ratio: 1 });
    await leaderboard.click();
    await button(page, 'Edit world').click();
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    await expect(page.getByLabel('Time limit')).toHaveValue('120');
});
