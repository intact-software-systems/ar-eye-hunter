import type { Page } from 'playwright';

import { button } from '../../../tests/playwright/fjordfall/studio-controls.ts';
import { colours } from '../src/drawing/palette.ts';
import { art } from './strokes.ts';

async function paperPoint(page: Page) {
    const bounds = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const size = Math.min(bounds.width, bounds.height) / 64;
    return (x: number, y: number) =>
        [bounds.x + bounds.width / 2 + (x - 31.5) * size, bounds.y + bounds.height / 2 + (y - 31.5) * size] as const;
}

export async function drawRecipe(page: Page, name: string, strokes = art[name]) {
    let count = 0;
    if (strokes.some(([, tool]) => tool === 'Rectangle' || tool === 'Ellipse')) {
        await button(page, 'More tools').click();
        count++;
    }
    async function choose(label: string) {
        const control = button(page, label);
        if (await control.getAttribute('aria-pressed') !== 'true') {
            await control.click();
            count++;
        }
    }
    for (const [ink, kind, coords, fill] of strokes) {
        await choose('Colour ' + colours[ink]);
        await choose(kind);
        const point = await paperPoint(page);
        const [x, y] = coords;
        await page.mouse.move(...point(x, y));
        await page.mouse.down();
        for (let i = 2; i < coords.length; i += 2) {
            await page.mouse.move(...point(coords[i], coords[i + 1]));
        }
        if (fill && kind === 'Pencil') {
            await page.mouse.move(...point(x, y));
        }
        await page.mouse.up();
        count++;
        if (fill) {
            await choose('Fill');
            const target = await paperPoint(page);
            await page.mouse.click(...target(...fill));
            count++;
        }
    }
    console.log(name, count, await page.getByLabel('Drawing canvas').boundingBox());
}
