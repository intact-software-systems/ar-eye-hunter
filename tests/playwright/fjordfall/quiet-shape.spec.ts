import { expect, test, type Locator } from '@playwright/test';

import { readArtworkBounds } from './model-framing-measurements.ts';
import { button } from './studio-controls.ts';

test('shape a trout before opening precise measurements', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Shape']) {
        await button(page, name).click();
    }
    const thickness = page.getByRole('slider', { name: 'Thickness', exact: true });
    const preset = page.getByLabel('Shape preset');
    await button(page, 'Edit details').click();
    for (
        const [width, height] of [[320, 568], [390, 844], [844, 390], [568, 320], [480, 320], [820, 1180], [1366, 768]]
    ) {
        await page.setViewportSize({ width, height });
        await preset.scrollIntoViewIfNeeded();
        await page.screenshot({ path: test.info().outputPath('details-' + width + '.jpg'), quality: 80 });
        const clipped = await preset.evaluate((select: HTMLSelectElement) => {
            const pen = document.createElement('canvas').getContext('2d')!;
            const style = getComputedStyle(select);
            pen.font = style.font;
            const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
            return Array.from(select.options, (option) => option.label).filter((label) =>
                pen.measureText(label).width > room
            );
        });
        expect.soft(clipped, String(width)).toEqual([]);
        await expect.soft(page.getByText(/blocks · .*footprint/)).toBeHidden({ timeout: 350 });
        for (
            const control of [
                preset,
                button(page, 'Round thickness'),
                button(page, 'Shape by touch'),
                button(page, 'Stretch'),
                button(page, 'Sculpt')
            ]
        ) {
            await control.scrollIntoViewIfNeeded();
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
    await preset.selectOption({ label: 'Round edges' });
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

test('rounding the body shows which surface will stay before accepting', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Shape']) {
        await button(page, name).click();
    }
    const smooth = button(page, 'Smooth');
    for (const surface of ['Blocky', 'Smooth']) {
        if (surface === 'Smooth') {
            await smooth.click();
        }
        const target = (await smooth.boundingBox())!;
        await button(page, 'Edit details').click();
        await button(page, 'Round thickness').click();
        const preview = page.getByLabel('Shape preview', { exact: true });
        const cue = preview.getByText('Body depth · Surface stays ' + surface);
        for (const [width, height] of [[320, 568], [480, 320], [820, 1180], [390, 844]]) {
            await page.setViewportSize({ width, height });
            await page.screenshot({ path: test.info().outputPath(surface + '-' + width + '.jpg'), quality: 85 });
            await expect.soft(cue).toBeInViewport({ ratio: 1, timeout: 400 });
            await expect.soft(button(page, 'Use shape')).toBeInViewport({ ratio: 1, timeout: 400 });
            const conflicts = await preview.getByRole('button').evaluateAll((buttons) => {
                return buttons.filter((button, index) => {
                    const box = button.getBoundingClientRect();
                    return buttons.slice(index + 1).some((other) => {
                        const next = other.getBoundingClientRect();
                        return box.right > next.left && box.bottom > next.top &&
                            box.left < next.right && box.top < next.bottom;
                    });
                }).map((button) => button.textContent);
            });
            expect.soft(conflicts, String(width)).toEqual([]);
        }
        await button(page, 'Use shape').click();
        await expect(button(page, surface)).toHaveAttribute('aria-pressed', 'true');
        const stillHitsSmooth = await smooth.evaluate((control, box) => {
            const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            return control.contains(hit);
        }, target);
        expect.soft(stillHitsSmooth, surface).toBe(true);
        await button(page, 'Undo').click();
        await button(page, 'Edit details').click();
        await expect(button(page, 'Round thickness')).toBeVisible();
        await button(page, 'Edit details').click();
    }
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
        const starter = ['Ideas', drawing, 'Use starter'];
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
