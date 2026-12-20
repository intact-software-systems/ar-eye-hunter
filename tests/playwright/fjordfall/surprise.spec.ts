import { expect, test } from '@playwright/test';

import {
    button,
    drawSquare,
    picture,
    worldFile
} from './studio-controls.ts';

test('surprise me offers a new editable mix each time without changing my original', async ({ page }) => {
    await drawSquare(page);
    const original = (await worldFile(page)).world.sketch;
    await button(page, 'Close').click();
    await button(page, 'Make it magical').click();
    const shuffle = button(page, 'Surprise me');
    const dialog = page.getByRole('dialog', { name: 'Make it magical' });
    const preview = dialog.locator(':scope > svg');
    const keep = button(page, 'Keep idea');
    for (const size of [{ width: 320, height: 568 }, { width: 568, height: 320 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(size);
        await expect(shuffle).toBeInViewport({ ratio: .99, timeout: 2500 });
        const before = await preview.innerHTML();
        await shuffle.click();
        await expect.poll(() => preview.innerHTML()).not.toBe(before);
        await expect(keep).toBeEnabled();
        await expect(keep).toBeInViewport({ ratio: .99 });
        await picture(page, 'surprise-' + size.width);
    }
    await page.setViewportSize({ width: 320, height: 568 });
    const sides = dialog.getByRole('combobox', { name: 'Sides' });
    await sides.selectOption({ label: 'Fox tail' });
    await picture(page, 'tail');
    const space = await sides.evaluate((element: HTMLSelectElement) => {
        const style = getComputedStyle(element);
        const context = document.createElement('canvas').getContext('2d')!;
        context.font = style.font;
        return element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) -
            context.measureText(element.value).width;
    });
    expect(space, 'leave room for the dropdown arrow').toBeGreaterThanOrEqual(16);
    await keep.click();
    const sketch = (await worldFile(page)).world.sketch;
    expect(sketch.layers![0].grid).toEqual(original.grid);
    expect(sketch.layers![1].name).toBe('My creature');
});

test('surprise explains when there is no room for any parts', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Fill').click();
    await page.getByLabel('Drawing canvas').click();
    await button(page, 'Make it magical').click();
    const status = page.getByRole('dialog', { name: 'Make it magical' }).getByRole('status');
    await expect(status).toContainText('No whole idea fits');
    await button(page, 'Surprise me').click();
    await expect(status).toContainText('No other mix fits', { timeout: 2000 });
    await expect(button(page, 'Keep idea')).toBeDisabled();
});
