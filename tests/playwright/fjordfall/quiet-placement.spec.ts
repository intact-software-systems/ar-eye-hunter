import {
    expect,
    test,
    type Locator,
    type Page
} from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

async function openPlacement(page: Page) {
    await page.goto('/');
    for (const name of ['Start drawing', 'Try the trout', 'Make 3D', 'Bring into my world']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Place here')).toBeVisible();
}

async function navigation(page: Page) {
    const positions = [];
    const header = page.getByRole('banner');
    for (const label of ['Place Creation 1', 'Fjordfall']) {
        await expect(header.getByText(label, { exact: true }).filter({ visible: true })).toBeInViewport({
            ratio: .98
        });
    }
    const worlds = (await button(page, 'Worlds').boundingBox())!;
    const title = (await header.getByText('Place Creation 1').boundingBox())!;
    expect(title.x - worlds.x - worlds.width).toBeGreaterThanOrEqual(4);
    for (const name of ['Home screen', 'Back one stage']) {
        const action = button(page, name);
        await expect(action).toBeInViewport({ ratio: .98 });
        const box = (await action.boundingBox())!;
        expect(box.y, name).toBeLessThan(44);
        positions.push([box.x, box.y]);
    }
    return positions;
}

async function checkTarget(action: Locator, name: string) {
    await expect(action).toBeInViewport({ ratio: .98 });
    const box = (await action.boundingBox())!;
    expect(Math.min(box.width, box.height), name).toBeGreaterThanOrEqual(44);
    expect(
        await action.evaluate((node) => {
            const { x, y, width, height } = node.getBoundingClientRect();
            return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        }),
        name
    ).toBe(true);
}

async function checkStage(page: Page, minimum: number) {
    const canvas = page.getByLabel('Fjordfall landscape', { exact: true });
    const stage = await canvas.evaluate((node) => {
        const { width, height, top, left } = node.getBoundingClientRect();
        const centre = document.elementFromPoint(left + width / 2, top + height / 2);
        return { share: width * height / (innerWidth * innerHeight), clear: centre === node };
    });
    expect(stage.clear).toBe(true);
    expect(stage.share).toBeGreaterThanOrEqual(minimum);
}

test('a clear placement view keeps navigation still as tools open and close', async ({ page }) => {
    await openPlacement(page);
    for (const [width, height, minimum] of [[320, 568, .70], [390, 780, .80], [568, 320, .55], [1366, 768, .80]]) {
        await page.setViewportSize({ width, height });
        await expect(button(page, 'Place here')).toBeInViewport({ ratio: .98 });
        await checkStage(page, minimum);
        const before = await navigation(page);
        for (const name of ['Land', 'Road', 'Water', 'Air', 'Rotate', 'More tools', 'Cancel', 'Place here']) {
            await checkTarget(button(page, name), name);
        }
        await button(page, 'More tools').click();
        await checkTarget(page.getByText('Advanced', { exact: true }), 'Advanced');
        expect(await navigation(page)).toEqual(before);
        await button(page, 'Hide tools').click();
        expect(await navigation(page)).toEqual(before);
    }
    await button(page, 'Back one stage').click();
    await expect(page.getByLabel('Creation workshop', { exact: true })).toBeVisible();
});

test('precision stays optional until requested and saves the chosen turn and position', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await openPlacement(page);
    const x = page.getByRole('spinbutton', { name: 'X', exact: true });
    const more = button(page, 'More tools');
    const hide = button(page, 'Hide tools');
    const advanced = page.getByText('Advanced', { exact: true });
    const remember = page.getByRole('checkbox', { name: 'Remember Advanced' });
    const depth = page.getByRole('slider', { name: /Depth/ });
    const footprint = page.getByText(/blocks · .* footprint/);
    await expect(x).toBeHidden({ timeout: 1200 });
    await button(page, 'Air').click();
    await button(page, 'Rotate').click();
    await more.click();
    await expect(x).toBeHidden();
    await expect(depth).toBeHidden({ timeout: 1200 });
    await expect(footprint).toBeHidden();
    await advanced.click();
    await expect(depth).toBeVisible();
    await expect(footprint).toBeVisible();
    await expect(remember).not.toBeChecked();
    await expect(page.getByRole('spinbutton', { name: 'Z', exact: true })).toBeVisible();
    await expect(page.getByRole('spinbutton', { name: 'Height' })).toHaveValue('4');
    await page.getByRole('checkbox', { name: 'Grid snap' }).check();
    await x.fill('6.2');
    await expect(x).toHaveValue('6');
    await hide.click();
    await more.click();
    await expect(x).toBeHidden();
    await advanced.click();
    await remember.check();
    await expect(remember).toBeEnabled();
    await expect(button(page, 'Preview')).toBeVisible();
    await page.reload();
    await more.click();
    await expect(remember).toBeChecked();
    await expect(x).toHaveValue('6');
    await remember.uncheck();
    await hide.click();
    await button(page, 'Place here').click();
    await expect(button(page, 'Saved')).toBeVisible();
    expect((await worldFile(page)).world.objects).toMatchObject([{ x: 6, height: 4, turns: 1 }]);
});
