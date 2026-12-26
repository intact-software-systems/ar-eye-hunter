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

async function expectVictoryPainting(page: Page, title: string) {
    const card = page.getByRole('status').filter({ hasText: title });
    await expect(card).toHaveText(title);
    const size = await card.locator('svg').boundingBox();
    expect(size?.width).toBeGreaterThanOrEqual(110);
    expect(size?.height).toBeGreaterThanOrEqual(60);
}

test('a songbird wakes the sleeping giant and can try again offline', async ({ page }) => {
    await start(page, 'The Sleeping Giant');
    const asleep = page.getByText('Wake the sleeping giant', { exact: true });
    await expect(asleep).toBeVisible();
    await picture(page, 'asleep');
    await button(page, 'Sing').click({ timeout: 3000 });
    await expect(asleep).toBeVisible();
    await page.keyboard.down('w');
    try {
        await expect(page.getByText('Sing now!', { exact: true })).toBeVisible({ timeout: 18000 });
    }
    finally {
        await page.keyboard.up('w');
    }
    await button(page, 'Sing').click({ timeout: 3000 });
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
    await expectVictoryPainting(page, 'Garden restored!');
    await button(page, 'Replay').click();
    await expect(snow).toBeVisible();
});

test('a rescue tug carries a family to shelter offline', async ({ page }) => {
    await start(page, 'The Flooded Village');
    await expect(page.getByText('Quest 0 / 2 · Collect Family raft', { exact: true })).toBeVisible();
    await picture(page, 'village');
    await page.keyboard.down('w');
    try {
        await expect(page.getByText('Family safe!', { exact: true })).toBeVisible({ timeout: 30000 });
    }
    finally {
        await page.keyboard.up('w');
    }
    await picture(page, 'shelter');
    await expectVictoryPainting(page, 'Family safe!');
    await button(page, 'Replay').click();
    await expect(page.getByText('Quest 0 / 2 · Collect Family raft', { exact: true })).toBeVisible();
    await expect(button(page, 'Replay')).toHaveCount(0);
});
