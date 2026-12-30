import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

import { hasDrawingAndWater } from './rendering-checks.ts';
import { button, picture } from './studio-controls.ts';

test('take a private postcard from play and find the same picture offline', async ({ page, context }) => {
    await page.goto('/');
    for (
        const name of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Step ashore in new Archipelago',
            'Play menu'
        ]
    ) {
        await button(page, name).click();
    }
    const postcard = button(page, 'Photo mode');
    await expect(page.getByRole('group', { name: 'Playback and camera' }).getByRole('button', { name: 'Photo mode' }))
        .toBeVisible({ timeout: 2000 });
    await expect(postcard).toBeInViewport({ ratio: 1, timeout: 3000 });
    await picture(page, 'postcard-menu');
    await postcard.click();
    const preview = page.getByLabel('Photo preview');
    await expect(preview).toBeVisible();
    await picture(page, 'postcard-editor');
    const save = button(page, 'Save to album');
    await expect(save).toBeInViewport({ ratio: 1, timeout: 3000 });
    await button(page, 'My Fjordfall Album').click();
    await expect(page.getByText('No postcards yet.')).toBeVisible();
    await button(page, 'Back to editing').click();
    const framed = await preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL().split(',')[1]);
    expect(await page.evaluate(hasDrawingAndWater, { bytes: framed, drawing: 'trout' as const, minimumWater: 0 })).toBe(
        true
    );
    await save.click();
    await expect(page.getByText('Postcard saved on this device.')).toBeVisible();
    const card = page.getByAltText('Saved postcard');
    await button(page, 'Back to editing').click();
    await button(page, 'Back to menu').click();
    await expect(postcard).toBeFocused();
    await button(page, 'Close').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await button(page, 'Enter world').click();
    await button(page, 'Play menu').click();
    await postcard.click();
    await button(page, 'My Fjordfall Album').click();
    await expect(card).toHaveCount(1);
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download PNG' }).click();
    const bytes = await readFile(await (await download).path());
    expect(bytes.equals(Buffer.from(framed, 'base64'))).toBe(true);
});

test('a wider square postcard keeps the explorer and more of the world', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    for (const name of ['Choose world', 'Grasslands', 'Camera', 'Play menu', 'Photo mode']) {
        await button(page, name).click();
    }
    const preview = page.getByLabel('Photo preview');
    const pixels = () => preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    await page.getByLabel('Frame shape').selectOption('Square');
    const original = await pixels();
    await picture(page, 'square');
    const wider = button(page, 'Wider view');
    await wider.click();
    await expect(wider).toHaveAttribute('aria-pressed', 'true');
    const wide = await pixels();
    expect(wide === original).toBe(false);
    await picture(page, 'wide');
    await expect(page.getByLabel('Focus distance')).toBeInViewport({ ratio: .98, timeout: 1200 });
    await button(page, 'Save to album').click();
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download PNG' }).click();
    const bytes = await readFile(await (await download).path());
    expect(bytes.equals(Buffer.from(wide.split(',')[1], 'base64'))).toBe(true);
    await button(page, 'Back to editing').click();
    await wider.click();
    expect((await pixels()) === original).toBe(true);
});
