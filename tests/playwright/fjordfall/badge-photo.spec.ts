import {
    expect,
    test,
    type Page
} from '@playwright/test';
import { readFile } from 'node:fs/promises';

import { draftBootAndGoHome, selectBootDraft } from './explorer-controls.ts';
import {
    button,
    changePlaySpeed,
    picture
} from './studio-controls.ts';

async function openPhotoMode(page: Page) {
    await changePlaySpeed(page, '0');
    await button(page, 'Photo mode').click();
}

function bootInk(canvas: HTMLCanvasElement) {
    const side = Math.ceil(Math.min(canvas.width, canvas.height) / 4);
    const pixels = canvas.getContext('2d')!.getImageData(canvas.width - side, canvas.height - side, side, side).data;
    let orange = 0, red = 0;
    for (let i = 0; i < pixels.length; i += 4) {
        const [r, g, b] = pixels.subarray(i, i + 3);
        if (r === 255 && g === 173 && b === 60) {
            orange++;
        }
        if (r === 204 && g === 65 && b === 68) {
            red++;
        }
    }
    return { orange, red };
}

test('choose whether my boot badge signs a photo and recover the signed PNG offline', async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await draftBootAndGoHome(page);
    await button(page, 'My explorer').click();
    await button(page, 'Wear').click();
    await selectBootDraft(page);
    await page.getByRole('combobox', { name: 'Wear as' }).selectOption('Badge');
    await button(page, 'Try on').click();
    await button(page, 'Keep explorer').click();
    await expect(page.getByText('Explorer saved on this device.')).toBeVisible();
    await button(page, 'Done').click();
    await button(page, 'Choose world').click();
    await button(page, 'Grasslands').click();
    await openPhotoMode(page);
    const preview = page.getByLabel('Photo preview');
    const png = () => preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    const original = await png();
    const corner = await preview.evaluate(bootInk);
    const badge = button(page, 'Add my badge');
    await expect(badge).toHaveAttribute('aria-pressed', 'false');
    await badge.click();
    await expect(badge).toHaveAttribute('aria-pressed', 'true');
    const ink = await preview.evaluate(bootInk);
    expect(ink.orange).toBeGreaterThan(corner.orange + 50);
    expect(ink.red).toBeGreaterThan(corner.red);
    await picture(page, 'signed-postcard');
    await expect(preview).toBeInViewport({ ratio: .99, timeout: 2000 });
    const signed = await png();
    await badge.click();
    expect(await png() === original).toBe(true);
    await badge.click();
    await button(page, 'Save to album').click();
    await expect(page.getByText('Postcard saved on this device.')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await button(page, 'Enter world').click();
    await openPhotoMode(page);
    await expect(badge).toHaveAttribute('aria-pressed', 'false');
    await button(page, 'My Fjordfall Album').click();
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download PNG' }).click();
    const saved = test.info().outputPath('offline-postcard.png');
    await (await download).saveAs(saved);
    const bytes = await readFile(saved);
    expect(bytes.equals(Buffer.from(signed.split(',')[1], 'base64'))).toBe(true);
});
