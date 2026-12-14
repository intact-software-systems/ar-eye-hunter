import { expect, test } from '@playwright/test';
import { button, picture } from './studio-controls.ts';

test('pick a moving creation, mark the lagoon and clear the directions', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Try the trout',
            'Make 3D',
            'Bring to life',
            'Swim',
            'Choose world',
            'Archipelago',
            'Release fish'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'Follow fish')).toBeVisible();
    const open = button(page, 'Map');
    if (test.info().project.name === 'phone') {
        await page.setViewportSize({ width: 667, height: 375 });
        await expect(open).toBeVisible();
        const mapBox = (await open.boundingBox())!;
        const followBox = (await button(page, 'Follow fish').boundingBox())!;
        expect(mapBox.x + mapBox.width).toBeLessThan(followBox.x);
        await page.setViewportSize({ width: 390, height: 844 });
    }
    await expect(open).toBeVisible({ timeout: 1500 });
    await open.click();
    const map = page.getByRole('dialog', { name: 'Exploration map' });
    await expect(map).toBeVisible();
    await expect(map.getByText('You', { exact: true })).toBeVisible();
    const places = map.getByLabel('Landmark');
    await expect(places).toContainText('Dock');
    await expect(places).toContainText('Cabin');
    await places.selectOption({ label: 'Creation 1' });
    await button(page, 'Nearby').click();
    await picture(page, 'exploration-map');
    await button(page, 'Guide me').click();
    const guide = page.getByLabel('Waypoint directions');
    await expect(guide).toContainText('Creation 1');
    await page.keyboard.press('m');
    await expect(map).toBeVisible();
    await map.getByLabel('World map').click({ position: { x: 53, y: 42 } });
    await button(page, 'Guide me').click();
    await expect(guide).toContainText('Map pin');
    await button(page, 'Clear waypoint').click();
    await expect(guide).toHaveCount(0);
    await open.click();
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
    await button(page, 'Follow fish').click();
    await expect(button(page, 'Return to shore')).toBeVisible();
});

test('follow bridge directions from the avatar, including in third person', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Enter world').click();
    await button(page, 'Camera').click();
    await button(page, 'Map').click();
    await page.getByLabel('Landmark').selectOption({ label: 'Bridge' });
    await button(page, 'Guide me').click();
    const guide = page.getByLabel('Waypoint directions');
    await expect(guide).toHaveText('Bridge · Ahead · 24 m');
    await page.keyboard.down('w');
    await expect(guide).toHaveText(/Bridge · Ahead · 2[0-2] m/);
    await page.keyboard.up('w');
    await picture(page, 'guide');
    await button(page, 'Edit world').click();
    await button(page, 'Enter world').click();
    await expect(guide).toHaveCount(0);
});

test('tap the bridge marker or place a keyboard pin, with reachable controls after rotation', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Enter world').click();
    await button(page, 'Map').click();
    const canvas = page.getByLabel('World map');
    const box = (await canvas.boundingBox())!;
    await canvas.click({ position: { x: 12, y: 50 } });
    await expect(button(page, 'Guide me')).toBeDisabled({ timeout: 1200 });
    await expect(page.getByText('Outside the cove. Choose a point closer to the bridge.')).toBeVisible();
    await canvas.click({ position: { x: box.width / 2, y: box.height * 28 / 60 } });
    const places = page.getByLabel('Landmark');
    await expect(places.locator('option:checked')).toHaveText('Bridge', { timeout: 1200 });
    await canvas.press('ArrowLeft');
    await expect(places.locator('option:checked')).toHaveText('Map pin');
    if (test.info().project.name === 'phone') {
        await page.setViewportSize({ width: 844, height: 390 });
        await expect(button(page, 'Guide me')).toBeInViewport({ ratio: 1, timeout: 1200 });
        await expect(canvas).toBeInViewport({ ratio: .95 });
    }
    await button(page, 'Guide me').click();
    await expect(page.getByLabel('Waypoint directions')).toContainText('Map pin');
});
