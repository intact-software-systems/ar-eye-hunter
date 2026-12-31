import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { failDatabaseOpen } from './fail-database-open.ts';
import { holdWorldSave } from './hold-world-save.ts';
import { button, worldFile } from './studio-controls.ts';

async function choose(page: Page, ...names: string[]) {
    for (const name of names) {
        await button(page, name).click();
    }
}

test('customise a preview, cancel, then place one copy with the chosen physics and heading', async ({ page }) => {
    await page.goto('/');
    await choose(page, 'Start drawing', 'Ideas', 'Use starter', 'Make 3D');
    const original = (await worldFile(page)).world;
    const customise = page.getByRole('group', { name: 'Customise', exact: true });
    for (const action of ['Cancel', 'Place in world']) {
        await choose(page, 'Close', 'Play in world');
        await expect(customise.getByText('Customise', { exact: true })).toBeVisible({ timeout: 2000 });
        await customise.getByRole('button', { name: 'Fly', exact: true }).click();
        await expect(page.getByText('Fly preview', { exact: true })).toBeVisible();
        await choose(page, 'Berry');
        await page.getByRole('dialog').getByText('Physics', { exact: true }).click();
        const weight = page.getByRole('slider', { name: 'Weight' });
        await expect(weight).not.toHaveValue('10');
        await weight.press('End');
        await choose(page, 'Copy here', 'Move left', 'Turn creation', 'Position');
        const dialog = page.getByRole('dialog');
        const point = (await dialog.innerText()).match(/(-?\d+(?:\.\d+)?), (-?\d+(?:\.\d+)?) · 90°/);
        if (!point) {
            throw new Error('Missing position or heading');
        }
        await expect(button(page, 'Take flight')).toBeVisible();
        await dialog.getByRole('button', { name: action, exact: true }).click();
        const { world } = await worldFile(page);
        if (action === 'Cancel') {
            expect(world).toEqual(original);
        }
        else {
            expect(world.id).toBe(original.id);
            expect(world.sketch).toEqual(original.sketch);
            expect(world.objects).toHaveLength(1);
            expect(world.objects[0]).toMatchObject({
                x: Number(point[1]),
                z: Number(point[2]),
                turns: 1,
                physics: { weight: 10 },
                travelDesign: { wings: { tint: 0xff3399 } }
            });
        }
    }
});

test('keep for later, retry a failed flight and ignore another tap during save', async ({ page, hasTouch }) => {
    await page.goto('/');
    await choose(page, 'Start drawing', 'Ideas', 'Use starter', 'Make 3D');
    const original = (await worldFile(page)).world;
    await choose(page, 'Close', 'Play in world', 'Fly', 'Berry', 'Save design');
    expect((await worldFile(page)).world).toEqual(original);
    await choose(page, 'Close', 'Play in world');
    const fly = button(page, 'Fly now');
    await expect(fly).toBeEnabled();
    await failDatabaseOpen(page, 'fjordfall', 'once');
    await fly.click();
    await expect(page.getByRole('dialog')).toContainText(/could not save/i);
    await page.evaluate(holdWorldSave, false);
    await fly.click();
    await expect(fly).toBeDisabled();
    const box = await fly.boundingBox();
    if (!box) {
        throw new Error('Missing launch control');
    }
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (hasTouch) {
        await page.touchscreen.tap(x, y);
    }
    else {
        await page.mouse.click(x, y);
    }
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await choose(page, 'Edit world');
    const { world } = await worldFile(page);
    expect(world.id).toBe(original.id);
    expect(world.sketch).toEqual(original.sketch);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].sketch.grid).toEqual(original.sketch.grid);
    expect(world.objects[0].travelDesign?.wings?.tint).toBe(0xff3399);
});

test('show face and companion alongside the six quick starts in short landscape', async ({ page }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await choose(page, 'Ideas', 'Use starter', 'Make 3D', 'Play in world');
    const dialog = page.getByRole('dialog');
    await page.screenshot({ path: test.info().outputPath('landscape.png') });
    expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    for (
        const name of [
            'See preview',
            'Fly now',
            'Drive now',
            'Walk now',
            'Crawl now',
            'Swim now',
            'Step ashore in new Archipelago',
            'Face',
            'Make a friend'
        ]
    ) {
        const control = dialog.getByRole('button', { name, exact: true });
        await expect(control).toBeInViewport({ ratio: 1, timeout: 2500 });
        const box = await control.boundingBox();
        expect(box?.height, name).toBeGreaterThanOrEqual(44);
        expect(box?.width, name).toBeGreaterThanOrEqual(44);
    }
});
