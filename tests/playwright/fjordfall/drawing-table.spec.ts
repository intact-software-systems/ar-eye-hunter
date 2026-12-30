import {
    expect,
    test,
    type Locator
} from '@playwright/test';

import { button, picture } from './studio-controls.ts';

async function expectReachable(control: Locator) {
    await expect.soft(control).toBeInViewport({ ratio: .99, timeout: 1000 });
    expect.soft(
        await control.evaluate((node) => {
            const { x, y, width, height } = node.getBoundingClientRect();
            return width >= 44 && height >= 44 &&
                node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        }),
        control.toString()
    ).toBe(true);
}

for (const [width, height] of [[320, 568], [390, 844], [568, 320], [768, 561]]) {
    test('Draw keeps the tools, chosen colour and Make 3D in reach at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.goto('/');
        await button(page, 'Start drawing').click();
        const make = button(page, 'Make 3D');
        await expect(make).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const position = await make.boundingBox();
        await picture(page, 'fresh-paper-' + width);
        for (const name of ['Pencil', 'Fill', 'Eraser', 'Undo', 'Make 3D', 'Ideas', 'Draw mine']) {
            await expectReachable(button(page, name));
        }

        await button(page, 'Draw mine').click();
        const canvas = page.getByLabel('Drawing canvas');
        await canvas.click();
        await expect(button(page, 'Clear')).toBeHidden();
        await expect(button(page, 'Pose')).toBeHidden();
        await expectReachable(make);
        const highlight = await make.evaluate((node) => getComputedStyle(node).backgroundColor);
        for (const name of ['More tools', 'Enter world']) {
            await expect(button(page, name)).not.toHaveCSS('background-color', highlight, { timeout: 1500 });
        }
        expect.soft(await make.boundingBox()).toEqual(position);
        await button(page, 'Undo').click();
        await expect(button(page, 'Clear')).toBeHidden();

        const white = button(page, 'Colour #ffffff');
        const next = button(page, 'Next colours');
        await expect(next).toBeVisible({ timeout: 1500 });
        await expectReachable(next);
        for (let step = 0; step < 12 && await next.isEnabled(); step++) {
            await next.click();
        }
        await expectReachable(white);
        await white.click();
        await canvas.click();
        await expect(white).toHaveAttribute('aria-pressed', 'true');
        await expectReachable(white);
        expect(await make.boundingBox()).toEqual(position);
        await button(page, 'Previous colours').click();
        await expect(next).toBeEnabled();
    });
}

for (const [width, height] of [[320, 568], [480, 320]]) {
    test('Six views keeps materials and colour paging within reach at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.goto('/');
        for (
            const name of [
                'Start drawing',
                'Ideas',
                'Use starter',
                'Make 3D',
                'Shape',
                'Edit details',
                'Edit six views'
            ]
        ) {
            await button(page, name).click();
        }
        const dialog = page.getByRole('dialog', { name: 'Edit six views' });
        const next = button(page, 'Next colours');
        const previous = button(page, 'Previous colours');
        await expect(next).toBeEnabled();
        await expectReachable(dialog.getByLabel('Material', { exact: true }));
        await expectReachable(button(page, 'Colours and surfaces'));
        await expectReachable(next);
        await expectReachable(previous);

        for (let step = 0; step < 16 && await next.isEnabled(); step++) {
            await next.click();
        }
        const white = button(page, 'Colour #ffffff');
        await expectReachable(white);
        await white.click();
        await expect(white).toHaveAttribute('aria-pressed', 'true');
        await previous.click();
        await expect(next).toBeEnabled();
    });
}

test('a colour stays under the finger when Ellipse adds a size choice', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'More tools', 'Layers', 'Add layer', 'Done']) {
        await button(page, name).click();
    }
    const ink = button(page, 'Colour #65c7ec');
    const before = (await ink.boundingBox())!;
    await picture(page, 'pencil-palette');
    await button(page, 'Ellipse').click();
    await picture(page, 'ellipse-palette');
    await page.mouse.click(before.x + before.width / 2, before.y + before.height / 2);
    await expect(ink).toHaveAttribute('aria-pressed', 'true', { timeout: 1200 });
    await expectReachable(page.getByLabel('Brush width'));
});
