import { expect, test, type Page } from '@playwright/test';

import {
    button,
    drawBoot,
    picture,
    place,
    worldFile
} from './studio-controls.ts';

test('drive a new drawing to rescue the trout from Home', async ({ page, hasTouch }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await picture(page, 'world-chooser');
    await expect(button(page, 'Adventures')).toBeInViewport({ ratio: 1 });
    await button(page, 'Adventures').click();
    const adventures = page.getByRole('dialog', { name: 'Adventures' });
    await adventures.getByRole('button', { name: 'Rescue', exact: true }).click();
    await button(page, 'Draw something new').click();
    await expect(button(page, 'Use drawing')).toBeDisabled();
    const paper = page.getByLabel('New drawing blocks');
    const bounds = await paper.boundingBox();
    if (!bounds) {
        throw new Error('No visible drawing surface');
    }
    const { x, y, width, height } = bounds;
    await page.mouse.move(x + width * .3, y + height * .4);
    await page.mouse.down();
    await page.mouse.move(x + width * .5, y + height * .6, { steps: 5 });
    await page.mouse.move(x + width * .7, y + height * .4, { steps: 5 });
    await page.mouse.up();
    await button(page, 'Use drawing').click();
    await button(page, 'Drive').click();
    await picture(page, 'rescue-ready');
    await button(page, 'Start adventure').click();
    await expect(page.getByText(/Quest 0 \/ 3 · Collect Stranded trout/)).toBeVisible();
    await expect(button(page, 'Exit My ride')).toBeVisible();
    await picture(page, 'driving');
    await page.getByLabel('Play speed').selectOption('0.25');
    if (hasTouch) {
        const gas = button(page, 'Gas');
        await expect(gas).toBeInViewport({ ratio: 1 });
        await gas.hover();
        await page.mouse.down();
    }
    else {
        await page.keyboard.down('w');
    }
    await expect(page.getByText(/Quest 1 \/ 3 · Reach Safe bank/)).toBeVisible({ timeout: 14000 });
    await expect(page.getByText(/Quest 2 \/ 3 · Reach Bridge shelter/)).toBeVisible({ timeout: 14000 });
    await expect(page.getByText(/solo won/)).toBeVisible({ timeout: 18000 });
    if (hasTouch) {
        await page.mouse.up();
    }
    else {
        await page.keyboard.up('w');
    }
    await expect(page.getByText('Trout rescued!')).toBeVisible();
    await picture(page, 'rescued');
    await button(page, 'Replay').click();
    await expect(button(page, 'Exit My ride')).toBeVisible();
    await expect(page.getByText(/Quest 0 \/ 3 · Collect Stranded trout/)).toBeVisible();
});

test('fly the revised library boot and return to the unchanged original world', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (request) => {
        const { pathname } = new URL(request.url());
        if (pathname.startsWith('/api/')) {
            requests.push(pathname);
        }
    });

    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await place(page);
    await expect(button(page, 'Saved')).toBeVisible();
    const original = (await worldFile(page)).world;
    await page.getByText('My library', { exact: true }).click();
    await button(page, 'Edit a copy').click();
    const name = page.getByLabel('Object name');
    await name.fill('Flying boot');
    await name.press('Enter');
    await button(page, 'Shape').click();
    const depth = page.getByRole('slider', { name: /Depth/ });
    await depth.press('ArrowRight');
    const revisedDepth = Number(await depth.inputValue());
    expect(revisedDepth).not.toBe(original.objects[0].sketch.depth);
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    if (!await button(page, 'Save world').isVisible()) {
        await page.getByText('My library', { exact: true }).click();
    }
    await button(page, 'Save next version').click();
    await expect(page.getByText('2 versions')).toBeVisible();
    await button(page, 'Home').click();
    await page.reload();
    await button(page, 'Choose world').click();
    await button(page, 'Adventures').click();
    const adventures = page.getByRole('dialog', { name: 'Adventures' });
    await adventures.getByRole('button', { name: 'Rescue', exact: true }).click();
    await button(page, 'My creations').click();
    await picture(page, 'choose-boot');
    await adventures.getByRole('button', { name: /Flying boot/ }).click();
    await button(page, 'Fly').click();
    await button(page, 'Start adventure').click();
    await expect(button(page, 'Exit Flying boot')).toBeVisible();
    await expect(page.getByText(/Quest 0 \/ 3 · Collect Stranded trout/)).toBeVisible();
    await picture(page, 'flying-boot');
    await page.keyboard.down('w');
    await expect(page.getByText(/solo won/)).toBeVisible({ timeout: 18000 });
    await page.keyboard.up('w');
    await button(page, 'Edit world').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const adventure = (await worldFile(page)).world;
    expect(adventure.id).not.toBe(original.id);
    expect(adventure.objects).toContainEqual(expect.objectContaining({
        name: 'Flying boot',
        sketch: { ...original.objects[0].sketch, depth: revisedDepth }
    }));
    await button(page, 'Fjordfall · 1 objects · 2').click();
    await expect(button(page, 'Worlds')).toContainText('Fjordfall');
    const returned = (await worldFile(page)).world;
    expect(returned.id).toBe(original.id);
    expect(returned.objects).toEqual(original.objects);
    expect(returned.game).toBeUndefined();
    await page.getByText('My library', { exact: true }).click();
    await expect(page.getByText('2 versions')).toBeVisible();
    expect(requests).toEqual([]);
});

test('cancel or fail to launch from Games without replacing the current course', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    await button(page, 'Race').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const original = (await worldFile(page)).world;
    await button(page, 'Close').click();
    const adventures = page.getByRole('dialog', { name: 'Adventures' });
    await button(page, 'Adventures').click();
    await adventures.getByRole('button', { name: 'Rescue', exact: true }).click();
    await button(page, 'In this world').click();
    await adventures.getByRole('button', { name: 'First gate' }).click();
    await button(page, 'Cancel').click();
    await expect(adventures).toBeHidden();

    await button(page, 'Adventures').click();
    await adventures.getByRole('button', { name: 'Rescue', exact: true }).click();
    await button(page, 'Use starter').click();
    await failNextWorldSave(page);
    await button(page, 'Start adventure').click();
    await expect(adventures.getByRole('alert')).toContainText(/storage/i);
    await button(page, 'Cancel').click();
    await expect(adventures).toBeHidden();
    await page.reload();
    expect((await worldFile(page)).world).toEqual(original);
});

test('retry a failed adventure with the same quick drawing', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Adventures').click();
    const adventures = page.getByRole('dialog', { name: 'Adventures' });
    await adventures.getByRole('button', { name: 'Rescue', exact: true }).click();
    await button(page, 'Draw something new').click();
    const paper = page.getByLabel('New drawing blocks');
    await paper.click();
    await expect(button(page, 'Use drawing')).toBeEnabled();
    const drawing = await paper.screenshot();
    await button(page, 'Use drawing').click();
    await failNextWorldSave(page);
    await button(page, 'Start adventure').click();
    await expect(adventures.getByRole('alert')).toContainText(/storage/i);
    await expect(button(page, 'Start adventure')).toBeEnabled();
    await adventures.getByRole('button', { name: 'Back', exact: true }).click();
    expect(await paper.screenshot()).toEqual(drawing);
    await button(page, 'Use drawing').click();
    await button(page, 'Start adventure').click();
    await expect(button(page, 'Exit My ride')).toBeVisible();
    await button(page, 'Edit world').click();
    await expect(adventures).toBeHidden();
});

async function failNextWorldSave(page: Page) {
    await page.evaluate(() => {
        const open = indexedDB.open.bind(indexedDB);
        indexedDB.open = (name, version) => {
            if (name === 'fjordfall') {
                indexedDB.open = open;
                throw new Error('Storage unavailable');
            }
            return open(name, version);
        };
    });
}
