import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { button, picture } from './studio-controls.ts';

async function choose(page: Page, labels: readonly string[]) {
    for (const label of labels) {
        await button(page, label).click();
    }
}

test.beforeEach(async ({ page }) => {
    await page.goto('/#studio');
    await choose(page, ['Try the trout', 'Make 3D', 'Bring to life']);
});

test('low drive keeps the pedals live and yields to the camera cycle', async ({ page }) => {
    await choose(page, ['Drive', 'Choose world', 'Fjordfall · 0 objects', 'Start driving', 'Shots']);
    await expect(button(page, 'Gentle bank')).toBeDisabled();
    await picture(page, 'drive-options');
    await button(page, 'Low drive').click();
    await page.keyboard.down('w');
    await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
    await page.keyboard.up('w');
    await expect(button(page, 'Steady')).toHaveAccessibleDescription('Low drive');
    await picture(page, 'driving');
    await choose(page, ['Camera', 'Shots']);
    await expect(button(page, 'Low drive')).toBeDisabled();
    await choose(page, ['Close', 'Exit Creation 1']);
    await expect(button(page, 'Free flight')).toBeVisible();
});

test('bank and dive keep flight, shore and photo controls available', async ({ page }) => {
    await choose(page, ['Swim', 'Choose world', 'Archipelago', 'Release fish', 'Free flight', 'Shots', 'Gentle bank']);
    await page.keyboard.down('r');
    await expect(page.getByLabel('Flight height')).toHaveText(/^(?:[7-9]|[1-9]\d+) m$/);
    await page.keyboard.up('r');
    await expect(button(page, 'Steady')).toHaveAccessibleDescription('Gentle bank');
    await choose(page, ['Return to avatar', 'Follow fish', 'Shots', 'Smooth dive']);
    await expect(button(page, 'Steady')).toHaveAccessibleDescription('Smooth dive');
    if (test.info().project.name === 'phone') {
        const steady = (await button(page, 'Steady').boundingBox())!;
        const shore = (await button(page, 'Return to shore').boundingBox())!;
        expect(steady.height).toBeGreaterThanOrEqual(44);
        expect(steady.y).toBeLessThanOrEqual(shore.y);
    }
    await page.getByLabel('Play speed').selectOption('0');
    await button(page, 'Photo mode').click();
    await expect(page.getByRole('dialog', { name: 'Photo mode' })).toBeVisible();
    await choose(page, ['Back to freeze', 'Resume', 'Steady', 'Return to shore']);
    await expect(button(page, 'Camera')).toBeVisible();
});

test('skip reveals, follow a companion and return to steady with reduced motion', async ({ page }) => {
    await choose(page, ['Companion', 'Fjordfall · 0 objects', 'Meet companion']);
    await page.getByLabel('Play speed').selectOption('0.25');
    await choose(page, ['Shots', 'Arrival', 'Skip', 'Shots', 'Awakening']);
    await expect(button(page, 'Skip')).toHaveAccessibleDescription('Awakening');
    await page.keyboard.press('w');
    await choose(page, ['Shots', 'Follow companion']);
    await expect(button(page, 'Steady')).toHaveAccessibleDescription('Follow companion');
    if (test.info().project.name === 'phone') {
        const camera = (await button(page, 'Camera').boundingBox())!;
        const flight = (await button(page, 'Free flight').boundingBox())!;
        expect(camera.y).toBeCloseTo(flight.y, 0);
    }
    await picture(page, 'follow');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(button(page, 'Steady')).toBeHidden();
    await expect(button(page, 'Shots')).toBeHidden();
    await expect(button(page, 'Camera')).toBeVisible();
});

test('shots leave the compact vehicle camera and horn within reach', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await choose(page, [
        'Drive',
        'Keep for later',
        'Bring to life',
        'Fly',
        'Choose world',
        'Fjordfall · 0 objects',
        'Take flight'
    ]);
    await expect(button(page, 'Shots')).toBeVisible();
    await picture(page, 'compact-controls');
    const shots = (await button(page, 'Shots').boundingBox())!;
    for (const name of ['Camera', 'Honk', 'Show controls']) {
        const control = (await button(page, name).boundingBox())!;
        const overlap = shots.x < control.x + control.width && shots.x + shots.width > control.x &&
            shots.y < control.y + control.height && shots.y + shots.height > control.y;
        expect(overlap, name).toBe(false);
    }
});
