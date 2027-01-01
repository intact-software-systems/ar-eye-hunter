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
    for (const name of ['Stretch', 'Sculpt', 'Round thickness', 'Clay or plush', 'Edit outline']) {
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
                button(page, 'Shape by touch'),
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
    // The square paper sits in the middle of a canvas that is wider on a desktop.
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const radius = Math.min(box.width, box.height) / 4;
    await page.mouse.move(x - radius, y - radius);
    await page.mouse.down();
    await page.mouse.move(x + radius, y + radius);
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

test('Draw in 3D is available before opening Shape and returns to the same tray', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, name).click();
    }
    const shape = button(page, 'Shape');
    const draw = button(page, 'Pencil');
    const tools = page.getByRole('complementary', { name: 'Draw in 3D' });
    await expect(shape).toHaveAttribute('aria-expanded', 'false');
    await expect(draw).toHaveCount(1);
    for (
        const [width, height] of [[390, 844], [320, 568], [568, 320], [844, 390], [820, 1180], [1366, 768], [480, 320]]
    ) {
        await page.setViewportSize({ width, height });
        await picture(page, 'folded-' + width);
        for (const action of [shape, button(page, 'Powers'), draw, button(page, 'Play in world')]) {
            await expect.soft(action, String(width)).toBeInViewport({ ratio: .99, timeout: 600 });
            const box = (await action.boundingBox())!;
            expect.soft(Math.min(box.width, box.height), String(width)).toBeGreaterThanOrEqual(44);
            const reachable = await action.evaluate((node) => {
                const rect = node.getBoundingClientRect();
                return [rect.top + 2, rect.bottom - 2].every((y) =>
                    node.contains(document.elementFromPoint(rect.x + rect.width / 2, y))
                );
            });
            expect.soft(reachable, width + ' ' + action).toBe(true);
        }
    }
    await draw.click();
    await expect(tools).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(shape).toHaveAttribute('aria-expanded', 'false');
    await shape.click();
    await button(page, 'Draw in 3D').click();
    await button(page, 'Back one stage').click();
    await expect(shape).toHaveAttribute('aria-expanded', 'true');
    await expect(button(page, 'Draw in 3D')).toHaveCount(1);
    await button(page, 'Draw in 3D').click();
    await button(page, 'Done').click();
    await expect(shape).toHaveAttribute('aria-expanded', 'true');
    await button(page, 'Hide tools').click();
    await draw.click();
    await page.getByLabel('Creation workshop', { exact: true }).click();
    await button(page, 'Done').click();
    await expect(tools).toBeHidden();
    await expect(shape).toHaveAttribute('aria-expanded', 'false');
    await expect(button(page, 'Undo')).toBeEnabled();
});
