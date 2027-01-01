import { expect, test } from '@playwright/test';

import {
    button,
    drawSquare,
    picture
} from './studio-controls.ts';

test('inspect a raised patch from above without sculpting or losing it', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await drawSquare(page);
    for (const name of ['Make 3D', 'Shape', 'Shape by touch']) {
        await button(page, name).click();
    }
    const model = page.getByLabel('Creation workshop', { exact: true });
    await model.press('ArrowUp');
    await model.press('Enter');
    await expect(button(page, 'Undo')).toBeEnabled();
    await button(page, 'View').click();
    await button(page, 'Top').click();
    await expect(button(page, 'Top')).toHaveAttribute('aria-pressed', 'true');
    await model.press('ArrowUp');
    await model.click();
    await picture(page, 'above');
    await button(page, 'Fit').click();
    await button(page, 'Sculpt').click();
    await button(page, 'Undo').click();
    await expect(button(page, 'Undo')).toBeDisabled();
});

test('inflate a cheek with a small brush and recover the last size', async ({ page }) => {
    await drawSquare(page);
    for (const name of ['Make 3D', 'Sculpt', 'Inflate', 'More']) {
        await button(page, name).click();
    }
    const width = page.getByLabel('Brush width');
    await width.selectOption('3');
    await button(page, 'More').click();
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    await canvas.press('ArrowUp');
    await expect(page.getByRole('status').filter({ hasText: 'Inflate 1' })).toBeVisible();
    await canvas.press('Enter');
    await picture(page, 'cheek');
    await page.setViewportSize({ width: 320, height: 568 });
    await button(page, 'More').click();
    await button(page, 'Hide tools').click();
    const bounds = (await canvas.boundingBox())!;
    expect(bounds.width * bounds.height / (320 * 568)).toBeGreaterThanOrEqual(.7);
    await button(page, 'Tools').click();
    await button(page, 'More').click();
    await expect(width).toHaveValue('3');
    await picture(page, 'compact');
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

test('shape by touch offers five direct gestures and squares an inflated patch', async ({ page, hasTouch }) => {
    await drawSquare(page);
    for (const name of ['Make 3D', 'Shape', 'Shape by touch']) {
        await button(page, name).click();
    }
    for (const [width, height] of [[320, 568], [480, 320], [820, 1180]]) {
        await page.setViewportSize({ width, height });
        for (const name of ['Pull', 'Stretch', 'Bend', 'Square', 'Inflate']) {
            const action = button(page, name);
            await expect(action).toBeInViewport({ ratio: 1 });
            const reachable = await action.evaluate((element) => {
                const rect = element.getBoundingClientRect();
                const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
                return Math.min(rect.width, rect.height) >= 44 && element.contains(hit);
            });
            expect(reachable, name + ' at ' + width).toBe(true);
            if (hasTouch) {
                await action.tap();
            }
            else {
                await action.click();
            }
            await expect(action).toHaveAttribute('aria-pressed', 'true');
        }
        await picture(page, 'touch-' + width);
        await button(page, 'More').click();
        const advanced = page.getByLabel('Shape gesture');
        await expect(advanced).toBeInViewport({ ratio: 1 });
        for (const gesture of ['Curl', 'Move', 'Join', 'Soft join', 'Pinch', 'Squash', 'Smooth', 'Recess', 'Scarf']) {
            await advanced.selectOption(gesture);
            await expect(advanced).toHaveValue(gesture);
        }
        await button(page, 'More').click();
    }
    const model = page.getByLabel('Creation workshop', { exact: true });
    for (const gesture of ['Inflate', 'Square']) {
        await button(page, gesture).click();
        const box = (await model.boundingBox())!;
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y - 48);
        await expect(page.getByRole('status').filter({ hasText: gesture === 'Inflate' ? 'Inflate 3' : 'Flatten · 3' }))
            .toBeVisible();
        await page.mouse.up();
    }
    await button(page, 'Undo').click();
    await expect(button(page, 'Redo')).toBeEnabled();
    await expect(button(page, 'Undo')).toBeEnabled();
});
