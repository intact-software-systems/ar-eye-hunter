import { expect, test } from '@playwright/test';

import { failDatabaseOpen } from './fail-database-open.ts';
import {
    button,
    drawSquare,
    place,
    worldFile
} from './studio-controls.ts';

test('shape a stationary creation in Play and undo only the change', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await drawSquare(page);
    await place(page);
    const before = (await worldFile(page)).world.objects[0];
    await page.keyboard.press('Escape');
    await button(page, 'Enter world').click();
    const actions = button(page, 'Actions for Creation 1');
    await actions.click();
    await button(page, 'Shape').click({ timeout: 3000 });
    await page.getByLabel('Touch model').press('ArrowUp');
    await expect(button(page, 'Keep edit')).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(actions).toBeVisible();
    await page.keyboard.press('x');
    await button(page, 'Shape').click();
    const box = (await page.getByLabel('Touch model').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 32);
    await page.mouse.up();
    await button(page, 'Keep edit').click();
    await expect(actions).toBeVisible();
    await button(page, 'Edit world').click();
    const after = (await worldFile(page)).world.objects[0];
    expect(after.sketch).not.toEqual(before.sketch);
    expect({ ...after, sketch: before.sketch }).toEqual(before);
    await page.keyboard.press('Escape');
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.objects[0]).toEqual(before);
});

test('tap the creation and return to Play with the new shape offline', async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await drawSquare(page);
    await place(page);
    await button(page, 'Enter world').click();
    await expect(button(page, 'Actions for Creation 1')).toBeVisible();
    // The creation is above the explorer in the walking camera.
    await page.mouse.click(195, 240);
    await button(page, 'Shape').click({ timeout: 2500 });
    await page.setViewportSize({ width: 844, height: 390 });
    await page.getByLabel('Touch model').press('ArrowUp');
    await expect(button(page, 'Keep edit')).toBeInViewport();
    await button(page, 'Keep edit').click();
    await expect(page.getByText('Reshaped Creation 1')).toBeVisible();
    await button(page, 'Edit world').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const changed = (await worldFile(page)).world.objects[0];
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    expect((await worldFile(page)).world.objects[0]).toEqual(changed);
});

test('show a failed shape save and retry from Play', async ({ page }) => {
    await drawSquare(page);
    await place(page);
    await button(page, 'Enter world').click();
    await button(page, 'Actions for Creation 1').click();
    await button(page, 'Shape').click();
    await page.getByLabel('Touch model').press('ArrowUp');
    await failDatabaseOpen(page, 'fjordfall', 'once');
    await button(page, 'Keep edit').click();
    await button(page, 'Retry save').click({ timeout: 3500 });
    await button(page, 'Edit world').click();
    await expect(button(page, 'Saved')).toBeVisible();
});

test('try walking, flapping and steering from Shape before placing anything', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await drawSquare(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Shape').click();
    for (const role of ['Walk', 'Fly', 'Drive']) {
        await page.getByLabel('Try motion').selectOption(role, { timeout: 2500 });
        await expect(button(page, 'Back')).toBeVisible();
        await expect(page.getByText('Testing ' + role, { exact: true })).toBeVisible({ timeout: 3000 });
        await page.keyboard.down('w');
        await page.waitForTimeout(250);
        await page.keyboard.up('w');
        await button(page, 'Back').click();
        await expect(button(page, 'Edit details')).toBeVisible({ timeout: 3500 });
        await expect(page.getByLabel('Undo', { exact: true })).toBeDisabled();
    }
    await button(page, 'Edit details').click();
    await button(page, 'Shape by touch').click();
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    await canvas.press('ArrowUp');
    await canvas.press('Enter');
    await expect(button(page, 'Undo')).toBeEnabled();
});
