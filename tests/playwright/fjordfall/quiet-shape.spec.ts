import { expect, test, type Locator } from '@playwright/test';

import { readArtworkBounds } from './model-framing-measurements.ts';
import { button } from './studio-controls.ts';

test('shape a trout before opening precise measurements', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    for (const name of ['Start drawing', 'Try the trout', 'Make 3D', 'Shape']) {
        await button(page, name).click();
    }
    const thickness = page.getByRole('slider', { name: 'Thickness', exact: true });
    const preset = page.getByLabel('Shape preset');
    for (const [width, height] of [[320, 568], [390, 844], [844, 390], [568, 320], [480, 320], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        await page.screenshot({ path: test.info().outputPath('shape-' + width + '.jpg'), quality: 80 });
        await expect.soft(page.getByText(/blocks · .*footprint/)).toBeHidden({ timeout: 350 });
        for (
            const control of [
                thickness,
                preset,
                button(page, 'Blocky'),
                button(page, 'Smooth'),
                button(page, 'Try round body'),
                button(page, 'Shape by touch'),
                button(page, 'Stretch'),
                button(page, 'Sculpt')
            ]
        ) {
            await expect.soft(control).toBeInViewport({ ratio: .98, timeout: 400 });
            const box = (await control.boundingBox())!;
            expect.soft(Math.min(box.width, box.height), control.toString()).toBeGreaterThanOrEqual(44);
        }
    }
    await expect(page.getByText('Properties', { exact: true })).toBeHidden();
    await button(page, 'Stretch').click();
    const dialog = page.getByRole('dialog', { name: 'Reshape' });
    await expect(dialog.getByRole('button', { name: 'Stretch' })).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Cancel').click();
    const original = await preset.inputValue();
    await preset.selectOption('Round');
    await expect(preset).toHaveValue('Round');
    await button(page, 'Undo').click();
    await expect(preset).toHaveValue(original);
    await page.getByText('Advanced', { exact: true }).click();
    await expect(page.getByText(/blocks · .*footprint/)).toBeVisible();
    await expect(page.getByText('Properties', { exact: true })).toBeVisible();
    await thickness.press('End');
    await expect(page.getByText(/16 blocks deep/)).toBeVisible();
    await page.getByRole('checkbox', { name: 'Remember Advanced' }).check();
    await button(page, 'Paint').click();
    await button(page, 'Shape').click();
    await expect(page.getByText('Properties', { exact: true })).toBeVisible();
    await button(page, 'Place in world').click();
    await expect(page.getByText(/blocks · .*footprint/)).toBeHidden();
});

async function artwork(canvas: Locator, tool: string) {
    const bytes = await canvas.screenshot({
        path: test.info().outputPath(tool + '.png'),
        scale: 'css',
        style: '.workshop-camera { visibility: hidden; }'
    });
    const { left, right, bottom, top, margin } = await readArtworkBounds(bytes);
    expect(margin, tool).toBeGreaterThan(0);
    const box = (await canvas.boundingBox())!;
    return {
        x: (left + right - box.width) / 2,
        y: (top + bottom - box.height) / 2,
        width: right - left + 1,
        height: bottom - top + 1
    };
}

for (const drawing of ['Trout', 'Car', 'House']) {
    test(`switching tools keeps the ${drawing} and its camera while undoing a shape edit`, async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/#studio');
        const starter = drawing === 'Trout' ? ['Try the trout'] : ['Ideas', drawing, 'Use starter'];
        for (const name of [...starter, 'Make 3D', 'Camera', 'Front', 'Turn left', 'Done', 'Shape']) {
            await button(page, name).click();
        }
        const object = page.getByLabel('Object name', { exact: true });
        await object.fill(drawing);
        await object.blur();
        const thickness = page.getByRole('slider', { name: 'Thickness', exact: true });
        const initial = await thickness.inputValue();
        await thickness.press(initial === '1' ? 'ArrowRight' : 'ArrowLeft');
        await expect(thickness).not.toHaveValue(initial);
        const canvas = page.getByLabel('Creation workshop', { exact: true });
        const before = await artwork(canvas, 'before');
        expect(before.width).toBeGreaterThan(195);
        for (const name of ['Paint', 'Parts', 'Powers', 'Shape']) {
            await button(page, name).click();
            await expect(button(page, name)).toHaveAttribute('aria-expanded', 'true');
            await expect(page.getByLabel('Camera view', { exact: true })).toHaveText('Free');
            await expect(object).toHaveValue(drawing);
            const after = await artwork(canvas, name);
            // Parts shortens the canvas enough to refit the tall house.
            expect(Math.abs(after.x - before.x), name).toBeLessThan(10);
            expect(Math.abs(after.y - before.y), name).toBeLessThan(10);
            expect(Math.abs(after.width / before.width - 1), name).toBeLessThan(.1);
            expect(Math.abs(after.height / before.height - 1), name).toBeLessThan(.1);
            if (name === 'Shape') {
                expect(after).toEqual(before);
            }
        }
        await expect(thickness).not.toHaveValue(initial);
        await button(page, 'Undo').click();
        await expect(thickness).toHaveValue(initial);
        await expect(object).toHaveValue(drawing);
    });
}
