import { expect, type Page } from '@playwright/test';

import { button } from './studio-controls.ts';

export async function openDiskShapes(page: Page) {
    await page.goto('/');
    for (const label of ['Start drawing', 'Draw mine', 'More tools', 'Ellipse']) {
        await button(page, label).tap();
    }
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    const radius = Math.min(box.width, box.height) * 9.5 / 64;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x - radius, y - radius);
    await page.mouse.down();
    await page.mouse.move(x + radius, y + radius);
    await page.mouse.up();
    await expect(button(page, 'Undo')).toBeEnabled();
    for (const label of ['Make 3D', 'More shapes', 'Change shape']) {
        await button(page, label).tap();
    }
}
