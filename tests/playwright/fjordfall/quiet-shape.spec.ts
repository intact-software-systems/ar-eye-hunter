import { expect, test } from '@playwright/test';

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
