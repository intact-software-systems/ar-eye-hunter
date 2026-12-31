import {
    expect,
    test,
    type Locator
} from '@playwright/test';

import { button, picture } from './studio-controls.ts';

for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
    test.describe('Creative tools at ' + viewport.width, () => {
        test.use({ viewport });

        test.beforeEach(async ({ page }) => {
            await page.goto('/');
            await button(page, 'Start drawing').click();
            await button(page, 'Ideas').click();
            await button(page, 'Use starter').click();
        });

        test('draw with a wider brush beside colour without moving Make 3D', async ({ page }) => {
            await button(page, 'More tools').click();
            for (const name of ['Layers', 'Add layer', 'Done']) {
                await button(page, name).click();
            }
            const make = button(page, 'Make 3D');
            const position = await make.boundingBox();
            const drawing = page.getByLabel('Drawing canvas');
            const canvas = await drawing.boundingBox();
            await button(page, 'Brush').click();
            const width = page.getByLabel('Brush width');
            await expectControl(width);
            const selectedWidth = width.locator('option:checked');
            await expect(selectedWidth).toHaveText('Size');
            await expectControl(button(page, 'Colour #f56726'));
            await picture(page, 'default-width');
            await width.selectOption('5');
            await expect(width).toHaveValue('5');
            await expect(selectedWidth).toHaveText('5px');
            expect(await make.boundingBox()).toEqual(position);
            expect(await drawing.boundingBox()).toEqual(canvas);
            await picture(page, 'brush');
            await drawing.click();
            await button(page, 'Layers').click();
            await expect(page.getByText('25 painted pixels')).toBeVisible();
            await button(page, 'Done').click();
            await button(page, 'Eraser').click();
            await expect(width).toHaveValue('5');
            await width.selectOption({ label: 'Size' });
            await expect(width).toHaveValue('0');
            await button(page, 'Pencil').click();
            await expect(width).toBeHidden();
        });

        test('paint size and swatches are both in reach on entry', async ({ page }) => {
            await button(page, 'Make 3D').click();
            await button(page, 'Paint').click();
            const size = page.getByLabel('Brush size');
            await expectControl(size);
            await expectControl(button(page, 'Colour #f56726'));
            const selected = (await button(page, 'Colour #f56726').boundingBox())!;
            const field = (await size.boundingBox())!;
            expect(Math.abs(field.y - selected.y)).toBeLessThanOrEqual(selected.height + 24);
            await size.selectOption('3');
            await picture(page, 'paint');
            await button(page, 'Wrap').click();
            await expect(size).toBeHidden();
            await button(page, 'Wrap').click();
            await expect(size).toHaveValue('3');
        });

        test('select and subtract painted columns with the tools and count in view', async ({ page }) => {
            await button(page, 'Make 3D').click();
            await button(page, 'Parts').click();
            const columns = page.getByLabel('Select painted columns');
            await expect(columns).toBeInViewport({ ratio: 1 });
            for (const name of ['Wings', 'Brush', 'Rectangle', 'Lasso', 'Orbit', 'Add', 'Subtract', 'Clear']) {
                await expectControl(button(page, name));
            }
            await columns.click();
            await expect(page.getByText('54 blocks selected')).toBeInViewport({ ratio: 1 });
            await picture(page, 'parts');
            await button(page, 'Rectangle').click();
            await button(page, 'Subtract').click();
            await columns.click();
            await expect(page.getByText('48 blocks selected')).toBeInViewport({ ratio: 1 });
        });
    });
}

async function expectControl(control: Locator) {
    await expect(control).toBeInViewport({ ratio: 1 });
    const bounds = (await control.boundingBox())!;
    expect(Math.min(bounds.width, bounds.height)).toBeGreaterThanOrEqual(44);
}
