import { mkdir } from 'node:fs/promises';
import { webkit, type Page } from 'playwright';

import { button } from '../../../tests/playwright/fjordfall/studio-controls.ts';
import { drawRecipe } from './draw-recipe.ts';
import { art } from './strokes.ts';

const folder = process.env.FJORDFALL_CAPTURE ?? 'tmp/angles';
const views = ['Front', 'Back', 'Left', 'Right', 'Top', 'Bottom', 'Front top right', 'Back top left'];
async function capture(page: Page, path: string) {
    await page.evaluate(() =>
        new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    );
    await page.screenshot({ path: path + '.jpg', quality: 90 });
}

async function turn(page: Page, path: string) {
    await button(page, 'Camera').click();
    const angle = page.getByLabel('Choose angle', { exact: true });
    for (const [index, view] of views.entries()) {
        await angle.selectOption(view);
        await button(page, 'Done').click();
        await capture(page, path + index);
        await button(page, 'Camera').click();
    }
    await button(page, 'Done').click();
}

async function trial(page: Page, name: string) {
    const prefix = folder + '/' + name + '-';
    await page.goto(process.env.FJORDFALL_ORIGIN ?? 'http://127.0.0.1:4596/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawRecipe(page, name);
    await button(page, 'Saved').waitFor();
    await capture(page, prefix + 'paper');
    await button(page, 'Make 3D').click();
    await page.getByLabel('Creation workshop', { exact: true }).waitFor();
    await capture(page, prefix + 'first');
    if (await button(page, 'Use shape').isVisible()) {
        await button(page, 'Use shape').click();
    }
    await turn(page, prefix + 'first');
    if (await button(page, 'Polish 3D').isVisible()) {
        await button(page, 'Polish 3D').click();
        await button(page, 'Use shape').click();
        await turn(page, prefix + 'polish');
    }
}

async function main() {
    await mkdir(folder, { recursive: true });
    const browser = await webkit.launch();
    for (const name of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(art)) {
        const page = await browser.newPage({
            viewport: { width: 390, height: 844 },
            hasTouch: true,
            reducedMotion: 'reduce'
        });
        page.setDefaultTimeout(5000);
        try {
            await trial(page, name);
        }
        catch (error) {
            console.log(name, String(error).slice(0, 380));
            await capture(page, folder + '/' + name + '-problem');
            process.exitCode = 1;
        }
        await page.close();
    }
    await browser.close();
}
void main();
