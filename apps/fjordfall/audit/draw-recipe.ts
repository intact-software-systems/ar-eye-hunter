import type { Page } from 'playwright';

import { button } from '../../../tests/playwright/fjordfall/studio-controls.ts';
import { colours } from '../src/drawing/palette.ts';
import { art } from './strokes.ts';

export async function drawRecipe(page: Page, name: string, strokes = art[name]) {
    const bounds = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const size = Math.min(bounds.width, bounds.height) / 64;
    const pos = (x: number, y: number) =>
        [bounds.x + bounds.width / 2 + (x - 31.5) * size, bounds.y + bounds.height / 2 + (y - 31.5) * size] as const;
    let tool = 'Pencil', colour = 2, count = 0;
    const choose = async (next: string) => {
        if (tool !== next) {
            await button(page, next).click();
            tool = next;
            count++;
        }
    };
    for (const [ink, kind, coords, fill] of strokes) {
        if (ink !== colour) {
            await button(page, 'Colour ' + colours[ink]).click();
            colour = ink;
            count++;
        }
        await choose(kind);
        const [x, y] = coords;
        await page.mouse.move(...pos(x, y));
        await page.mouse.down();
        for (let i = 2; i < coords.length; i += 2) {
            await page.mouse.move(...pos(coords[i], coords[i + 1]));
        }
        if (fill && kind === 'Pencil') {
            await page.mouse.move(...pos(x, y));
        }
        await page.mouse.up();
        count++;
        if (fill) {
            await choose('Fill');
            await page.mouse.click(...pos(...fill));
            count++;
        }
    }
    console.log(name, count, bounds);
}
