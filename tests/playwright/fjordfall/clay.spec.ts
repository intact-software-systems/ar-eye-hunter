import { expect, test } from '@playwright/test';

import {
    button,
    drawSquare,
    picture
} from './studio-controls.ts';

test('inspect a raised patch from above without sculpting or losing it', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await drawSquare(page);
    for (const name of ['Make 3D', 'Shape', 'Edit details', 'Shape by touch']) {
        await button(page, name).click();
    }
    const model = page.getByLabel('Touch model');
    await model.click();
    await button(page, 'Pull').click();
    const keep = button(page, 'Keep edit');
    await expect(keep).toBeEnabled();
    await button(page, 'View').click({ timeout: 3000 });
    await button(page, 'Top').click();
    await expect(page.getByRole('img', { name: 'Viewing from Top' })).toBeVisible({ timeout: 1500 });
    await model.press('ArrowUp');
    await model.click();
    await expect(keep).toBeEnabled();
    await picture(page, 'above');
    await button(page, 'Fit').click();
    await button(page, 'Resume shaping').click();
    await expect(page.getByRole('status').filter({ hasText: 'Pull 1' })).toBeVisible();
    await keep.click();
    await expect(button(page, 'Undo')).toBeEnabled();
});

test('inflate a cheek with a small brush and recover the last size', async ({ page }) => {
    await drawSquare(page);
    for (const name of ['Make 3D', 'Shape', 'Shape by touch', 'Inflate']) {
        await button(page, name).click({ timeout: 3000 });
    }
    await expect(page.getByText('Drag up to inflate')).toBeVisible({ timeout: 1500 });
    await page.getByLabel('Brush width').selectOption('3');
    await page.getByLabel('Touch model').click();
    await button(page, 'Pull').click();
    await expect(button(page, 'Keep edit')).toBeEnabled();
    await picture(page, 'cheek');
    await page.setViewportSize({ width: 320, height: 568 });
    await page.getByRole('dialog').getByRole('button', { name: 'Hide', exact: true }).click();
    const bounds = await page.getByLabel('Touch model').boundingBox();
    expect(bounds && bounds.width * bounds.height / (320 * 568)).toBeGreaterThanOrEqual(.7);
    await expect(page.getByRole('status').filter({ hasText: 'Inflate 1' })).toBeVisible({ timeout: 1500 });
    await picture(page, 'compact');
    await button(page, 'Keep edit').click();
    await button(page, 'Undo').click();
    await expect(button(page, 'Redo')).toBeEnabled();
});

test('compare two looks on my own drawing and undo the finish', async ({ page }) => {
    await drawSquare(page);
    for (const name of ['Make 3D', 'Paint', 'Try finishes']) {
        await button(page, name).click();
    }
    const looks = page.getByLabel('Starting style');
    await looks.selectOption({ label: 'Wooden toy' }, { timeout: 3000 });
    await expect(button(page, 'Wooden')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Original').click();
    await expect(button(page, 'Done')).toBeVisible();
    await looks.selectOption({ label: 'Soft toy' });
    await expect(button(page, 'Soft')).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'soft');
    await button(page, 'Keep finish').click();
    await button(page, 'Undo').click();
    await expect(button(page, 'Redo')).toBeEnabled();
});

test('shape by touch offers four direct gestures and squares an inflated patch', async ({ page, hasTouch }) => {
    await drawSquare(page);
    for (const name of ['Make 3D', 'Shape']) {
        await button(page, name).click();
    }
    const touch = button(page, 'Shape by touch');
    await expect(touch).toBeVisible({ timeout: 2000 });
    await touch.click();
    const dialog = page.getByRole('dialog', { name: 'Shape by touch' });
    const advanced = dialog.getByLabel('Shape gesture');
    const options = await advanced.locator('option').allTextContents();
    expect(options.sort()).toEqual([
        'Curl',
        'Join',
        'More',
        'Move',
        'Pinch',
        'Pull / push',
        'Recess',
        'Scarf',
        'Smooth',
        'Soft join',
        'Squash'
    ]);
    for (const [width, height] of [[320, 568], [480, 320], [820, 1180]]) {
        await page.setViewportSize({ width, height });
        for (const name of ['Stretch', 'Bend', 'Square off', 'Inflate']) {
            const action = dialog.getByRole('button', { name, exact: true });
            await expect(action).toBeInViewport({ ratio: 1 });
            if (hasTouch) {
                await action.tap();
            }
            else {
                await action.click();
            }
            await expect(action).toHaveAttribute('aria-pressed', 'true');
            await expect(advanced.locator('option:checked')).toHaveText('More');
        }
        await picture(page, 'touch-' + width);
    }
    const model = page.getByLabel('Touch model');
    for (const gesture of ['Inflate', 'Square off']) {
        if (gesture === 'Square off') {
            await touch.click();
            await button(page, gesture).click();
        }
        const box = (await model.boundingBox())!;
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y - 48);
        await expect(page.getByLabel('Edited model')).toBeVisible();
        await page.mouse.up();
        if (gesture === 'Square off') {
            await dialog.getByRole('button', { name: 'Less', exact: true }).click({ timeout: 2500 });
            await dialog.getByRole('button', { name: 'More', exact: true }).click();
        }
        await button(page, 'Keep edit').click();
    }
    await button(page, 'Undo').click();
    await expect(button(page, 'Redo')).toBeEnabled();
    await expect(button(page, 'Undo')).toBeEnabled();
});
