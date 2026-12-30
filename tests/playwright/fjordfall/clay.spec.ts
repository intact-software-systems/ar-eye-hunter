import { expect, test } from '@playwright/test';

import { button, drawSquare, picture } from './studio-controls.ts';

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

test('puff a cheek with a small brush and recover the last size', async ({ page }) => {
    await drawSquare(page);
    for (const name of ['Make 3D', 'Shape', 'Edit details', 'Shape by touch', 'Puff']) {
        await button(page, name).click({ timeout: 3000 });
    }
    await page.getByLabel('Brush width').selectOption('3');
    await page.getByLabel('Touch model').click();
    await button(page, 'Pull').click();
    await expect(button(page, 'Keep edit')).toBeEnabled();
    await picture(page, 'cheek');
    await page.setViewportSize({ width: 320, height: 568 });
    await page.getByRole('dialog').getByRole('button', { name: 'Hide', exact: true }).click();
    const bounds = await page.getByLabel('Touch model').boundingBox();
    expect(bounds && bounds.width * bounds.height / (320 * 568)).toBeGreaterThanOrEqual(.7);
    await expect(page.getByRole('status').filter({ hasText: 'Puff 1' })).toBeVisible({ timeout: 1500 });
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
