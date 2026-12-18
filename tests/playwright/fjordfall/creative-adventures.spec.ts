import { expect, test, type Page } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

async function start(page: Page, name: string) {
    await page.goto('/');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    for (const action of ['Choose world', 'Adventures', name, 'Use starter', 'Start adventure']) {
        await button(page, action).click();
    }
}

test('a songbird wakes the sleeping giant and can try again offline', async ({ page }) => {
    await start(page, 'The Sleeping Giant');
    const asleep = page.getByText('Wake the sleeping giant', { exact: true });
    await expect(asleep).toBeVisible();
    await picture(page, 'asleep');
    await page.keyboard.press('h');
    await expect(asleep).toBeVisible();
    await page.keyboard.down('w');
    try {
        await expect(page.getByText('Honk to sing!', { exact: true })).toBeVisible({ timeout: 18000 });
    }
    finally {
        await page.keyboard.up('w');
    }
    await page.keyboard.press('h');
    await expect(page.getByText('The giant wakes!', { exact: true })).toBeVisible();
    await expect(page.getByText('0 km/h', { exact: true })).toBeVisible();
    await picture(page, 'awake');
    await button(page, 'Replay').click();
    await expect(asleep).toBeVisible();
});

test('the bee restores the garden offline', async ({ page }) => {
    await start(page, 'The Lost Colours');
    const snow = page.getByText('Colours 0/3', { exact: true });
    await expect(snow).toBeVisible();
    await picture(page, 'snow');
    await page.keyboard.down('w');
    try {
        await expect(page.getByText('Garden restored!', { exact: true })).toBeVisible({ timeout: 18000 });
    }
    finally {
        await page.keyboard.up('w');
    }
    await picture(page, 'colours');
    const painting = page.getByRole('status').filter({ hasText: 'Garden restored!' }).locator('svg');
    const size = await painting.boundingBox();
    expect(size?.width).toBeGreaterThanOrEqual(110);
    expect(size?.height).toBeGreaterThanOrEqual(60);
    await button(page, 'Replay').click();
    await expect(snow).toBeVisible();
});
