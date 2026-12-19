import { expect, test, type Page } from '@playwright/test';
import { button, worldFile } from './studio-controls.ts';

async function trails(page: Page) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Graphics quality').selectOption('Low');
    await button(page, 'Close').click();
    await button(page, 'Choose world').click();
    await button(page, 'Discovery trails').click({ timeout: 3000 });
}

test('back out of the mill or walk to the waterwheel on Low', async ({ page }) => {
    await trails(page);
    await button(page, 'Back').click();
    await button(page, 'Discovery trails').click();
    await page.getByLabel('Destination', { exact: true }).selectOption('The Mountain Workshop');
    await page.getByLabel('Approach').selectOption('Start the motor');
    await button(page, 'Explore').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await page.keyboard.down('w');
    try {
        await expect(button(page, 'Interact with motor')).toBeVisible({ timeout: 8000 });
    }
    finally {
        await page.keyboard.up('w');
    }
    await button(page, 'Interact with motor').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.name).toBe('The Mountain Workshop');
    expect(world.objects.some((item) => item.name === 'motor')).toBe(true);
});

test('open the forest as a separate daylight trail', async ({ page }) => {
    await trails(page);
    await page.getByLabel('Destination', { exact: true }).selectOption('The Enchanted Forest');
    await page.getByLabel('Approach').selectOption('Follow a tiny traveller');
    await button(page, 'Explore').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.terrain?.night).toBe(false);
    expect(world.objects.find((o) => o.id === 'invention')?.parts?.[0].clip?.name).toBe('Scamper');
});
test('signal a reef crossing with a swimmer', async ({ page }) => {
    await trails(page);
    await page.getByLabel('Destination', { exact: true }).selectOption('The Coral Kingdom');
    await button(page, 'Explore').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await page.keyboard.down('w');
    try {
        await expect(button(page, 'Interact with Reef swimmer')).toBeVisible({ timeout: 8000 });
    }
    finally {
        await page.keyboard.up('w');
    }
    await button(page, 'Interact with Reef swimmer').click();
});

test('choose the cloud lift and reach the return pad', async ({ page }) => {
    await trails(page);
    await page.getByLabel('Destination', { exact: true }).selectOption('The Cloud Islands');
    await page.getByLabel('Approach').selectOption('Ride the lift');
    await button(page, 'Explore').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await page.keyboard.down('w');
    try {
        await expect(button(page, 'Interact with Return lift')).toBeVisible({ timeout: 8000 });
    }
    finally {
        await page.keyboard.up('w');
    }
});

test('dive with the shoal and get back to dry land on Low', async ({ page }) => {
    await trails(page);
    await page.getByLabel('Destination', { exact: true }).selectOption('The Coral Kingdom');
    await page.getByLabel('Approach').selectOption('Dive with the shoal', { timeout: 3000 });
    await button(page, 'Explore').click();
    await button(page, 'Become fish').click();
    await expect(button(page, 'Dive')).toBeInViewport();
    await button(page, 'Dive').click();
    await button(page, 'Return to shore').click();
    await expect(button(page, 'Become fish')).toBeVisible();
});
