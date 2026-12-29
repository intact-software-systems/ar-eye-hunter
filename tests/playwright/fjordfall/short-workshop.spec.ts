import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { button, picture } from './studio-controls.ts';

async function usableCanvas(page: Page) {
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    return canvas.evaluate((node) => {
        const { width, height, x, y } = node.getBoundingClientRect();
        const centre = document.elementFromPoint(x + width / 2, y + height / 2) === node;
        return { width, height, centre };
    });
}

async function checkFirstView(page: Page) {
    for (
        const name of [
            'Home screen',
            'Shape',
            'Paint',
            'Parts',
            'Powers',
            'Place in world',
            'Play in world'
        ]
    ) {
        const control = button(page, name);
        await expect(control).toBeInViewport({ ratio: 1, timeout: 2000 });
        const box = (await control.boundingBox())!;
        expect(Math.min(box.width, box.height), name).toBeGreaterThanOrEqual(44);
        await control.click({ trial: true, timeout: 2000 });
    }
}

for (const size of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
    test('leave room for a first drawing and both next steps at ' + size.width, async ({ page }) => {
        await page.setViewportSize(size);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/#studio');
        await button(page, 'Ideas').click();
        await button(page, 'Use starter').click();
        await button(page, 'Make 3D').click();
        await expect(page.getByLabel('Creation workshop', { exact: true })).toBeVisible();
        const view = await usableCanvas(page);
        await picture(page, 'first-' + size.width);
        await checkFirstView(page);
        expect(view.centre).toBe(true);
        expect(view.width * view.height).toBeGreaterThan(size.width * size.height * .55);
        for (const name of ['Shape', 'Paint', 'Parts', 'Powers']) {
            const choice = button(page, name);
            await choice.click();
            await expect(choice).toHaveAttribute('aria-expanded', 'true');
            if (name === 'Shape') {
                await expect.soft(page.getByRole('slider', { name: 'Thickness', exact: true })).toBeInViewport({
                    ratio: 1,
                    timeout: 1500
                });
                await picture(page, 'shape-' + size.width);
                await button(page, 'Edit details').click();
                for (
                    const option of [
                        'Clay or plush',
                        'Change shape',
                        'Shape by touch',
                        'Stretch',
                        'Sculpt',
                        'Edit outline',
                        'Shape family',
                        'Draw another view',
                        'Draw on a grid',
                        'Edit six views'
                    ]
                ) {
                    const tool = button(page, option);
                    await tool.scrollIntoViewIfNeeded();
                    await expect(tool).toBeInViewport({ ratio: 1, timeout: 1500 });
                    const dimensions = await tool.evaluate((node) => ({
                        width: node.getBoundingClientRect().width,
                        height: node.getBoundingClientRect().height,
                        overflow: node.scrollWidth - node.clientWidth
                    }));
                    expect.soft(dimensions.width, option).toBeGreaterThanOrEqual(44);
                    expect.soft(dimensions.height, option).toBeGreaterThanOrEqual(44);
                    expect.soft(dimensions.overflow, option).toBe(0);
                }
            }
            await button(page, 'Hide tools').click();
            await expect(choice).toHaveAttribute('aria-expanded', 'false');
        }
        await button(page, 'Play in world').click();
        await expect(page.getByRole('dialog', { name: 'Play in world' })).toBeVisible();
        await button(page, 'Cancel').click();
        await button(page, 'Place in world').click();
        await expect(button(page, 'Place')).toBeInViewport({ ratio: 1 });
    });
}
