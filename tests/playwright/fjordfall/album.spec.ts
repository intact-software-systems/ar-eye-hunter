import {
    expect,
    test,
    type Page
} from '@playwright/test';
import { readFile } from 'node:fs/promises';

import { button, picture } from './studio-controls.ts';

async function openCamera(page: Page) {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Grasslands').click();
    await page.getByLabel('Play speed').selectOption('0');
    await button(page, 'Photo mode').click();
}

test('save a cropped postcard on this device and reopen, download and delete it offline', async ({ page, context }) => {
    await openCamera(page);
    await page.getByLabel('Frame shape').selectOption('Square');
    await page.getByLabel('Photo zoom').press('ArrowRight');
    const preview = page.getByLabel('Photo preview');
    const framed = await preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    await button(page, 'Save to album').click();
    await expect(page.getByText('Postcard saved on this device.')).toBeVisible();
    await expect(page.getByAltText('Saved postcard')).toBeInViewport({ ratio: 0.99 });
    await expect(page.getByRole('link', { name: 'Download PNG' })).toBeInViewport({ ratio: 0.99 });
    await button(page, 'Back to editing').click();
    await expect(preview).toBeInViewport();
    expect(await preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL()) === framed).toBe(true);
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.close();
    await context.setOffline(true);
    const next = await context.newPage();
    await openCamera(next);
    await button(next, 'My Fjordfall Album').click();
    await expect(next.getByAltText('Saved postcard')).toBeInViewport({ ratio: 0.99 });
    await expect(next.getByRole('link', { name: 'Download PNG' })).toBeInViewport({ ratio: 0.99 });
    await picture(next, 'offline-album');
    const download = next.waitForEvent('download');
    await next.getByRole('link', { name: 'Download PNG' }).click();
    const bytes = await readFile(await (await download).path());
    expect(bytes.equals(Buffer.from(framed.split(',')[1], 'base64'))).toBe(true);
    await button(next, 'Delete postcard').click();
    await button(next, 'Confirm delete').click();
    await expect(next.getByText('No postcards yet.')).toBeVisible();
});

test('changing focus after rotation preserves the full original photo and explains the fallback', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openCamera(page);
    const preview = page.getByLabel('Photo preview');
    const original = await preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    await page.setViewportSize({ width: 844, height: 390 });
    const landscape = page.getByLabel('Fjordfall landscape');
    await expect.poll(() => landscape.evaluate((canvas: HTMLCanvasElement) => canvas.width > canvas.height)).toBe(true);

    const focus = page.getByLabel('Focus distance');
    await focus.selectOption('Near');
    expect(await preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL()) === original).toBe(true);
    const warning = page.getByText(/resized.*original photo/i);
    await expect(warning).toBeInViewport();
    await focus.selectOption('All');
    await expect(warning).toHaveCount(0);
});

test('focus and weather change a still while the original scene stays frozen', async ({ page }) => {
    await page.goto('/');
    for (
        const label of [
            'Choose world',
            'Grasslands',
            'Edit world',
            'Build',
            'Landmarks',
            'Village',
            'Add workshop',
            'Landscape'
        ]
    ) {
        await button(page, label).click();
    }
    await page.getByLabel('Weather').selectOption('Showers');
    await button(page, 'Done').click();
    await button(page, 'Enter world').click();
    await page.getByLabel('Play speed').selectOption('0');
    await button(page, 'Photo mode').click();
    const preview = page.getByLabel('Photo preview');
    const image = () => preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());

    // Distant terrain can still load while play is frozen. Compare effects on a stable landscape.
    await expect(async () => {
        const previous = await image();
        await button(page, 'Back to freeze').click();
        await button(page, 'Photo mode').click();
        expect(await image() === previous).toBe(true);
    }).toPass({ timeout: 15000 });
    const original = await image();
    const focus = page.getByLabel('Focus distance');
    await focus.selectOption('Near');
    const near = await image();
    expect(near === original).toBe(false);
    await focus.selectOption('Far');
    expect(await image() === near).toBe(false);
    await focus.selectOption('All');
    expect(await image() === original).toBe(true);
    await page.getByText('Weather time-lapse', { exact: true }).click();
    const timeline = page.getByRole('slider', { name: 'Weather time' });
    await button(page, 'Play time-lapse').click();
    await button(page, 'Save to album').focus();
    await expect(button(page, 'Play time-lapse')).toBeVisible({ timeout: 1200 });
    await button(page, 'Play time-lapse').click();
    await button(page, 'Pause time-lapse').click();
    await button(page, 'Play time-lapse').click();
    await expect(preview).toBeInViewport({ ratio: 0.99 });
    await expect(timeline).toBeInViewport({ ratio: 0.99 });
    await expect(button(page, 'Pause time-lapse')).toBeVisible();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(button(page, 'Pause time-lapse')).toBeHidden();
    await expect(button(page, 'Play time-lapse')).toBeHidden();
    await timeline.press('Home');
    await timeline.press('PageUp');
    await expect(preview).toBeInViewport({ ratio: 0.99 });
    await expect(timeline).toBeInViewport({ ratio: 0.99 });
    await expect.poll(image).not.toBe(original);
    await button(page, 'Reset weather').click();
    expect(await image() === original).toBe(true);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await button(page, 'Back to freeze').click();
    await button(page, 'Photo mode').click();
    expect(await image() === original).toBe(true);
});
