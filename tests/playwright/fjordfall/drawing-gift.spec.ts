import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

import {
    button,
    picture,
    place,
    worldFile
} from './studio-controls.ts';
import { suggestedWorldFilename } from './worlds-controls.ts';

test('download one drawing offline and edit a gift without changing its author’s world', async ({ page, browser, baseURL }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await expect(button(page, 'Saved')).toBeVisible();
    const original = await worldFile(page);
    await page.context().setOffline(true);
    await button(page, 'Together').click();
    await button(page, 'Make a gift').click();
    await page.getByRole('dialog').getByRole('button', { name: /Fjordfall.*Creation 1/ }).click();
    await button(page, 'Preview gift').click();
    await expect(page.getByLabel('Username')).toHaveCount(0);
    await picture(page, 'gift');
    const download = page.waitForEvent('download');
    await button(page, 'Download gift').click();
    const file = await (await download).path();
    await button(page, 'Done').click();
    await page.keyboard.press('Escape');
    const recipient = await browser.newPage({ baseURL });
    await recipient.goto('/#studio');
    await button(recipient, 'Worlds').click();
    await recipient.context().setOffline(true);
    await recipient.getByLabel('Import world').setInputFiles(file);
    await button(recipient, 'Gift').click();
    await button(recipient, 'Drive').click();
    await button(recipient, 'Keep ability').click();
    const edited = await worldFile(recipient);
    expect(edited.world.objects).toHaveLength(1);
    expect(edited.world.objects[0].abilities?.enabled).toContain('Drive');
    expect(edited.world.objects[0].sketch).toEqual(original.world.objects[0].sketch);
    expect(edited.world.sketch.grid.some(Boolean)).toBe(false);
    expect((await worldFile(page)).world).toEqual(original.world);
    await recipient.close();
});

test('give a chosen library drawing offline without exporting the version or private name', async ({ page, browserName }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    const name = page.getByLabel('Object name');
    await name.fill('Private trout');
    await name.press('Enter');
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Home screen').click();
    await page.context().setOffline(true);
    await button(page, 'My library').click();
    const card = page.getByRole('article').filter({ hasText: 'Private trout' });
    const give = card.getByRole('button', { name: 'Make a gift' });
    await expect(give).toBeVisible();
    await give.click();
    const preview = page.getByRole('dialog', { name: 'Preview gift' });
    await expect(preview).toContainText('Your world stays yours.');
    await preview.getByRole('button', { name: 'Cancel' }).click();
    await expect(give).toBeFocused();
    await button(page, 'Keep as version').click();
    await expect(button(page, 'Keep as version')).toBeHidden();
    await button(page, 'Copies, gifts & files').click();
    await give.click();
    const download = preview.getByRole('button', { name: 'Download gift' });
    await expect(download).toBeInViewport({ ratio: 1 });
    await picture(page, 'library-gift');
    const waiting = page.waitForEvent('download');
    await download.click();
    const file = await waiting;
    expect(file.suggestedFilename()).toBe(suggestedWorldFilename('A gift', browserName));
    const data = await readFile(await file.path(), 'utf8');
    expect(data).not.toContain('Private trout');
    expect(JSON.parse(data)).toMatchObject({ name: 'A gift', objects: [{ name: 'Gift' }] });
    await preview.getByRole('button', { name: 'Done' }).click();
    await expect(give).toBeFocused();
    await expect(card).toContainText('Private trout');
});
