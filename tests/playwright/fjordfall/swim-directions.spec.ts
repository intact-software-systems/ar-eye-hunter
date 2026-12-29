import { expect, test, type Locator, type Page } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

async function expectSeparate(first: Locator, second: Locator) {
    const a = (await first.boundingBox())!;
    const b = (await second.boundingBox())!;
    expect(
        a.y >= b.y + b.height || b.y >= a.y + a.height ||
            a.x >= b.x + b.width || b.x >= a.x + a.width,
        first + ' overlaps ' + second
    ).toBe(true);
}

async function launchSwimmer(page: Page, hand: 'left' | 'right' = 'right') {
    await page.goto('/');
    for (const name of ['Choose world', 'Archipelago', 'Draw']) {
        await button(page, name).click();
    }
    if (hand === 'left') {
        await openEditorSettings(page);
        await page.getByLabel('Left-handed play').check();
        await button(page, 'Close').click();
    }
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Swim now']) {
        await button(page, name).click();
    }
}

async function pickLandmark(page: Page, hand: 'left' | 'right' = 'right') {
    await launchSwimmer(page, hand);
    await button(page, 'Map').click();
    const landmark = page.getByLabel('Landmark');
    await expect(landmark).toBeInViewport({ ratio: 1 });
    await landmark.selectOption({ label: 'Big rock by the shell' });
}

test('directions stay clear of home controls when swimming away', async ({ page }) => {
    await pickLandmark(page);
    await button(page, 'Guide me').click();
    const directions = page.getByLabel('Waypoint directions');
    await expect(directions).toContainText('Big rock');
    await page.keyboard.press('a', { delay: 350 });
    await expect(button(page, 'Keep here')).toBeVisible();
    await expect(directions).toBeInViewport({ ratio: 1 });
    for (const name of ['Keep here', 'Return home']) {
        await expectSeparate(directions, button(page, name));
    }
});

for (const hand of ['left', 'right'] as const) {
    test('clear a swimming waypoint after rotation with ' + hand + '-handed play', async ({ page, hasTouch }) => {
        test.skip(!hasTouch);
        await page.setViewportSize({ width: 390, height: 844 });
        await pickLandmark(page, hand);
        await button(page, 'Swim nearby').tap();
        const clear = button(page, 'Clear waypoint');
        await expect(clear).toBeVisible();
        for (const [width, height] of [[320, 568], [480, 320], [568, 320], [667, 375], [740, 360], [712, 350]]) {
            await page.setViewportSize({ width, height });
            await expect(clear).toBeInViewport({ ratio: 1 });
            await expectSeparate(clear, button(page, 'Follow fish'));
        }
        await clear.tap();
        await expect(page.getByLabel('Waypoint directions')).toBeHidden();
    });
}

test('swim near a landmark and keep the new home explicitly', async ({ page }) => {
    await pickLandmark(page);
    const swim = button(page, 'Swim nearby');
    await expect.soft(button(page, 'Guide me')).not.toHaveClass(/primary/, { timeout: 500 });
    await expect(swim).toHaveClass(/primary/);
    await expect(swim).toBeInViewport({ ratio: 1, timeout: 2000 });
    await swim.click();
    const directions = page.getByLabel('Waypoint directions');
    await expect(directions).toContainText('Big rock by the shell · Arrived nearby · 7 m', { timeout: 1800 });
    await expect(page.getByText(/Keep here saves this spot as home/)).toBeVisible({ timeout: 1800 });
    await button(page, 'Map').click();
    await button(page, 'Guide me').click();
    await expect(directions).toContainText('· Nearby · Ahead · 7 m');
    await button(page, 'Keep here').click();
    await expect(page.getByText(/lives here · Saved/)).toBeVisible();
    await button(page, 'Keep playing').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    const [fish] = world.objects;
    expect(Math.hypot(fish.x + 2.5, fish.z - 17.5)).toBeLessThan(10);
});

test('Map shows where to swim while steering and clears the cue when following', async ({ page }) => {
    await launchSwimmer(page);
    const map = button(page, 'Map');
    const cue = map.getByText('Swim to…');
    await expect(cue).toBeVisible({ timeout: 2200 });
    for (const [width, height] of [[320, 568], [568, 320]]) {
        await page.setViewportSize({ width, height });
        await expect(map).toBeInViewport({ ratio: 1 });
        await expectSeparate(map, button(page, 'Edit world'));
        await expectSeparate(map, button(page, 'Follow fish'));
        const box = (await map.boundingBox())!;
        const label = (await cue.boundingBox())!;
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        expect(label.y + label.height).toBeLessThanOrEqual(box.y + box.height);
        expect(label.width).toBeLessThanOrEqual(box.width);
    }
    await button(page, 'Follow fish').click();
    await expect(map).toHaveText('Map');
});
