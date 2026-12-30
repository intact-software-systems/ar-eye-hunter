import { expect, test } from '@playwright/test';
import {
    button,
    picture,
    place,
    worldFile
} from './studio-controls.ts';

test('draw, sculpt, drive and transfer an editable creation', async ({ page, browser }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const requests: string[] = [];
    page.on('request', (request) => {
        if (request.url().includes('/api/')) {
            requests.push(request.url());
        }
    });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await picture(page, 'draw');
    await place(page);
    await picture(page, 'build');
    await button(page, 'Shape').click();
    await button(page, 'Remove').click();
    await page.getByLabel('Fjordfall landscape').click();
    await page.getByText('Advanced', { exact: true }).click();
    await expect(button(page, 'Reset blocks')).toBeAttached();
    await button(page, 'Undo').click();
    await expect(button(page, 'Reset blocks')).not.toBeAttached();
    await button(page, 'Redo').click();
    await button(page, 'Abilities').click();
    await button(page, 'Drive').click();
    await button(page, 'Keep ability').click();
    await expect(button(page, 'Drive')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Creation 1').click();
    await button(page, 'Enter world').click();
    await button(page, 'Drive Creation 1').click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await picture(page, 'drive');
    await button(page, 'Play menu').click();
    await button(page, 'Mute').click();
    await expect(button(page, 'Mute')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Close').click();
    await page.keyboard.down('w');
    await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
    await page.keyboard.up('w');
    await button(page, 'Exit Creation 1').click();
    await button(page, 'Edit world').click();
    const { world, file } = await worldFile(page);
    expect(Object.values(world.objects[0].sketch.overrides)).toEqual([0]);
    const fresh = await browser.newPage({ baseURL: test.info().project.use.baseURL });
    await fresh.goto('/#studio');
    await button(fresh, 'Worlds').click();
    await fresh.getByLabel('Import world').setInputFiles(file);
    await button(fresh, 'Creation 1').click();
    await expect(button(fresh, 'Drive')).toHaveAttribute('aria-pressed', 'true');
    const imported = await worldFile(fresh);
    expect(imported.world.id).not.toBe(world.id);
    expect(imported.world.objects).toEqual(world.objects);
    await fresh.close();
    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
});
