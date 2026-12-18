import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    changePlaySpeed,
    picture
} from './studio-controls.ts';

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
    await choose(page, ['Drive', 'Choose world', 'Fjordfall · 0 objects', 'Start driving', 'Play menu', 'Shots']);
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(button(page, 'Gentle bank')).toBeDisabled();
    await picture(page, 'drive-options');
    await button(page, 'Low drive').click();
    await page.keyboard.down('w');
    await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
    await page.keyboard.up('w');
    await expect(button(page, 'Steady')).toHaveAccessibleDescription('Low drive');
    await picture(page, 'driving');
    await choose(page, ['Camera', 'Play menu', 'Shots']);
    await expect(button(page, 'Low drive')).toBeDisabled();
    await choose(page, ['Close', 'Exit Creation 1']);
    await expect(button(page, 'Free flight')).toBeVisible();
});

test('bank and dive keep flight, shore and photo controls available', async ({ page }) => {
    await choose(page, [
        'Swim',
        'Choose world',
        'Archipelago',
        'Release fish',
        'Free flight',
        'Play menu',
        'Shots',
        'Gentle bank'
    ]);
    await page.keyboard.down('r');
    await expect(page.getByLabel('Flight height')).toHaveText(/^(?:[7-9]|[1-9]\d+) m$/);
    await page.keyboard.up('r');
    await expect(button(page, 'Steady')).toHaveAccessibleDescription('Gentle bank');
    await choose(page, [
        'Return to avatar',
        'Follow fish',
        'Play menu',
        'Shots',
        'Surface',
        'Skip',
        'Play menu',
        'Shots',
        'Smooth dive'
    ]);
    await expect(button(page, 'Steady')).toHaveAccessibleDescription('Smooth dive');
    if (test.info().project.name === 'phone') {
        const steady = (await button(page, 'Steady').boundingBox())!;
        const shore = (await button(page, 'Return to shore').boundingBox())!;
        expect(steady.height).toBeGreaterThanOrEqual(44);
        expect(steady.y).toBeLessThanOrEqual(shore.y);
    }
    await changePlaySpeed(page, '0');
    await button(page, 'Photo mode').click();
    await expect(page.getByRole('dialog', { name: 'Photo mode' })).toBeVisible();
    await choose(page, ['Back to freeze', 'Resume', 'Steady', 'Return to shore']);
    await expect(button(page, 'Camera')).toBeVisible();
});

test('skip reveals, follow a companion and return to steady with reduced motion', async ({ page }) => {
    await choose(page, ['Make a friend', 'Fjordfall · 0 objects', 'Meet companion']);
    await changePlaySpeed(page, '0.25');
    await choose(page, ['Play menu', 'Shots']);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Trip shots' })).toBeHidden();

    await choose(page, ['Play menu', 'Shots']);
    await page.keyboard.press('w');
    await button(page, 'Arrival').click();
    await expect(button(page, 'Skip')).toHaveAccessibleDescription('Arrival');
    await choose(page, ['Skip', 'Play menu', 'Shots', 'Awakening']);
    await expect(button(page, 'Skip')).toHaveAccessibleDescription('Awakening');
    await page.keyboard.press('w');
    await expect(button(page, 'Skip')).toBeHidden({ timeout: 2000 });
    await choose(page, ['Play menu', 'Shots', 'Welcome', 'Skip', 'Play menu', 'Shots', 'Follow companion']);
    await expect(button(page, 'Steady')).toHaveAccessibleDescription('Follow companion');
    if (test.info().project.name === 'phone') {
        const camera = (await button(page, 'Camera').boundingBox())!;
        const flight = (await button(page, 'Free flight').boundingBox())!;
        expect(camera.y).toBeCloseTo(flight.y, 0);
    }
    await picture(page, 'follow');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(button(page, 'Steady')).toBeHidden();
    await button(page, 'Play menu').click();
    await expect(button(page, 'Shots')).toBeHidden();
    await button(page, 'Close').click();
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
    await expect(button(page, 'Shots')).toBeHidden();
    await picture(page, 'compact-controls');
    const menu = (await button(page, 'Play menu').boundingBox())!;
    for (const name of ['Camera', 'Honk', 'Show controls']) {
        const control = (await button(page, name).boundingBox())!;
        const overlap = menu.x < control.x + control.width && menu.x + menu.width > control.x &&
            menu.y < control.y + control.height && menu.y + menu.height > control.y;
        expect(overlap, name).toBe(false);
    }
    await choose(page, ['Play menu', 'Shots', 'First flight']);
    await expect(button(page, 'Skip')).toHaveAccessibleDescription('First flight');
    await page.keyboard.press('w');
    await expect(button(page, 'Skip')).toBeHidden({ timeout: 2000 });
});
