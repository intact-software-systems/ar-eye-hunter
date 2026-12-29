import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('Shape keeps a short first row and leaves precision tools open between edits', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Shape']) {
        await button(page, name).click();
    }
    const details = button(page, 'Edit details');
    const preset = page.getByLabel('Shape preset');
    await expect(details).toHaveAttribute('aria-expanded', 'false');
    await expect(preset).toBeHidden();
    for (const name of ['Shape by touch', 'Stretch', 'Sculpt', 'Round thickness', 'Clay or plush', 'Edit outline']) {
        await expect(button(page, name)).toBeHidden();
    }
    const thickness = page.getByRole('slider', { name: 'Thickness', exact: true });
    for (
        const [width, height] of [[390, 844], [320, 568], [568, 320], [844, 390], [820, 1180], [1366, 768], [480, 320]]
    ) {
        await page.setViewportSize({ width, height });
        await picture(page, 'shape-' + width);
        for (
            const control of [
                thickness,
                button(page, 'Blocky'),
                button(page, 'Smooth'),
                button(page, 'Draw in 3D'),
                button(page, 'Change shape'),
                details
            ]
        ) {
            await expect.soft(control, String(width)).toBeInViewport({ ratio: .98, timeout: 500 });
            const box = (await control.boundingBox())!;
            expect.soft(Math.min(box.height, box.width), control.toString()).toBeGreaterThanOrEqual(44);
        }
    }
    const motion = (await page.getByLabel('Try motion', { exact: true }).boundingBox())!;
    const play = (await button(page, 'Play in world').boundingBox())!;
    expect.soft(motion.y + motion.height).toBeLessThanOrEqual(play.y);
    await details.click();
    await picture(page, 'details-480');
    await expect.soft(preset).toBeInViewport({ ratio: .98, timeout: 500 });
    await expect.soft(button(page, 'Stretch')).toBeInViewport({ ratio: .98, timeout: 500 });
    await button(page, 'Stretch').click();
    await button(page, 'Cancel').click();
    await expect(details).toHaveAttribute('aria-expanded', 'true');
    await expect(button(page, 'Round thickness')).toBeVisible();
    await details.click();
    await expect(preset).toBeHidden();
    await expect(button(page, 'Stretch')).toBeHidden();
    await expect(thickness).toBeInViewport({ ratio: .98 });
});

test('the auto-fill message takes a player straight to the opening they want to keep', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Draw mine', 'More tools', 'Ellipse']) {
        await button(page, name).click();
    }
    const box = (await page.getByLabel('Drawing canvas').boundingBox())!;
    await page.mouse.move(box.x + box.width * .25, box.y + box.height * .25);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .75, box.y + box.height * .75);
    await page.mouse.up();
    await button(page, 'Make 3D').click();
    const hint = page.getByText('Auto-filled · Edit in Openings');
    const openings = button(page, 'Openings');
    await expect(hint).toBeVisible();
    const shapes = button(page, 'More shapes');
    await expect(shapes).toHaveAttribute('aria-expanded', 'false', { timeout: 2000 });
    await expect(button(page, 'Soft')).toBeHidden();
    await expect(button(page, 'Clay or plush')).toBeHidden();
    for (const [width, height] of [[320, 568], [480, 320], [844, 390], [820, 1180], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        await picture(page, 'openings-' + width);
        await expect.soft(openings, String(width)).toBeInViewport({ ratio: .98, timeout: 500 });
        await expect.soft(shapes).toBeInViewport({ ratio: .98, timeout: 500 });
        await expect.soft(button(page, 'Use shape')).toBeInViewport({ ratio: .98, timeout: 500 });
        const message = (await hint.boundingBox())!;
        const action = (await openings.boundingBox())!;
        expect.soft(Math.abs(action.y - message.y)).toBeLessThan(44);
    }
    await page.setViewportSize({ width: 480, height: 320 });
    await shapes.click();
    await picture(page, 'more-shapes');
    await expect(button(page, 'Soft')).toBeInViewport({ ratio: .99 });
    await expect(button(page, 'Hollow')).toBeInViewport({ ratio: .99 });
    await shapes.click();
    await openings.click();
    await expect(page.getByRole('combobox', { name: 'Region', exact: true })).toBeFocused();
    await button(page, 'Keep open').click();
    await expect(hint).toBeHidden();
});
