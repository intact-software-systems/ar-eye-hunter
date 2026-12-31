import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { loseGraphicsContext } from './rendering-checks.ts';
import { button, picture, worldFile } from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

async function viewValley(page: Page, name: string) {
    const canvas = await page.getByLabel('Fjordfall landscape').boundingBox();
    const x = canvas!.width / 2, y = canvas!.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 98, { steps: 5 });
    await page.mouse.up();
    await page.evaluate(async () => {
        for (let frame = 0; frame < 20; frame++) {
            await new Promise(requestAnimationFrame);
        }
    });
    await expect(page.getByText('Lights on', { exact: true })).toBeHidden({ timeout: 1000 });
    await picture(page, name);
}

for (const quality of ['Low', 'High']) {
    test('follow the stream on ' + quality + ' after graphics recovery', async ({ page }) => {
        await page.goto('/');
        await button(page, 'Choose world').click();
        await button(page, 'Follow the stream').click();
        await button(page, 'Edit world').click();
        await openEditorSettings(page);
        await page.getByLabel('Graphics quality').selectOption(quality);
        await button(page, 'Close').click();
        await button(page, 'Enter world').click();
        const canvas = page.getByLabel('Fjordfall landscape');
        await canvas.evaluate(loseGraphicsContext);
        await expect(button(page, 'Retry graphics')).toBeVisible();
        await page.evaluate(() => document.dispatchEvent(new Event('recover')));
        await expect(button(page, 'Retry graphics')).toBeHidden();
        await expect(button(page, 'Edit world')).toBeVisible();
        await viewValley(page, 'stream-' + quality);
        await expect.poll(async () => {
            await page.keyboard.down('w');
            await page.evaluate(async () => {
                const start = performance.now();
                while (performance.now() - start < 1200) {
                    await new Promise(requestAnimationFrame);
                }
            });
            await page.keyboard.up('w');
            await button(page, 'Map').click();
            const position = await page.getByRole('dialog', { name: 'Exploration map' }).getByText(/↑ North/)
                .textContent();
            await button(page, 'Back').click();
            return position;
        }, { timeout: 24000 }).toMatch(/0, -(8|9|10) /);
        await button(page, 'Edit world').click();
        const { world } = await worldFile(page);
        expect(world.terrain?.edits['1,3,-6']).toBe('Water');
    });
}

test('winter lamps and summer daylight keep the same buildings', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Follow the stream').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await viewValley(page, 'summer');
    await button(page, 'Edit world').click();
    const before = (await worldFile(page)).world;
    await button(page, 'Close').click();
    await button(page, 'Build').click();
    await button(page, 'Nature').click();
    await page.getByLabel('Season').selectOption('Winter');
    await page.getByLabel('Night', { exact: true }).check();
    await button(page, 'Enter world').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await viewValley(page, 'winter');
    await button(page, 'Edit world').click();
    const after = (await worldFile(page)).world;
    expect(after.terrain).toEqual({ ...before.terrain, season: 'Winter', night: true });
    expect(after.objects).toEqual(before.objects);
});
