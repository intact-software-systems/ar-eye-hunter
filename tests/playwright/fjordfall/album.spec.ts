import {
    expect,
    test,
    type Page
} from '@playwright/test';
import { readFile } from 'node:fs/promises';

import {
    button,
    changePlaySpeed,
    picture
} from './studio-controls.ts';

async function openCamera(page: Page) {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Grasslands').click();
    await changePlaySpeed(page, '0');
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
            'Nature'
        ]
    ) {
        await button(page, label).click();
    }
    await page.getByLabel('Weather').selectOption('Showers');
    await button(page, 'Done').click();
    await button(page, 'Enter world').click();
    await changePlaySpeed(page, '0');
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

test('tell a story in chosen order and remove a page offline without losing the photo', async ({ page }) => {
    await openCamera(page);
    for (const caption of ['We met here.', 'Our first trip.']) {
        await button(page, 'Save to album').click();
        await button(page, 'Add to story').click();
        await page.getByLabel('Page caption').fill(caption);
        await button(page, 'Save page').click();
        await expect(button(page, 'Edit page')).toBeVisible();
        if (caption === 'We met here.') {
            await button(page, 'Back to editing').click();
            await page.getByLabel('Frame shape').selectOption('Square');
        }
    }
    await button(page, 'Edit page').click();
    await button(page, 'Earlier').click();
    await expect(page.getByText('Story saved.')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await openCamera(page);
    await button(page, 'My Fjordfall Album').click();
    await button(page, 'Read story').click();
    await expect(page.getByText('Our first trip.', { exact: true })).toBeVisible();
    await button(page, 'Next page').click();
    await expect(page.getByText('We met here.', { exact: true })).toBeVisible();
    await picture(page, 'storybook');
    await expect(button(page, 'Play story')).toBeVisible({ timeout: 1800 });
    await button(page, 'Play story').click();
    await expect(page.getByText('Our first trip.', { exact: true })).toBeVisible();
    await button(page, 'Pause story').click();
    await expect(button(page, 'Play story')).toBeVisible();
    await button(page, 'Play story').click();
    await expect(page.getByText('We met here.', { exact: true })).toBeVisible({ timeout: 6000 });
    await expect(button(page, 'Play story')).toBeVisible();
    await button(page, 'Back to postcards').click();
    await button(page, 'Edit page').click();
    await button(page, 'Remove page').click();
    await expect(button(page, 'Add to story')).toBeVisible();
    await expect(page.getByAltText('Saved postcard')).toBeVisible();
});

test('editing a story disarms deletion and protects new pages from another tab', async ({ page, context }) => {
    await openCamera(page);
    await button(page, 'Save to album').click();
    await button(page, 'Delete postcard').click();
    await expect.soft(page.getByText('Delete this postcard?')).toBeVisible({ timeout: 1200 });
    await expect.soft(page.getByText('Postcard saved on this device.')).toBeHidden({ timeout: 1200 });
    const other = await context.newPage();
    await openCamera(other);
    await button(other, 'My Fjordfall Album').click();
    await button(other, 'Delete postcard').click();
    await button(other, 'Add to story').click();
    const editor = other.getByLabel('Page caption');
    const field = (await editor.boundingBox())!;
    const gallery = (await other.getByRole('dialog', { name: 'My Fjordfall Album' }).boundingBox())!;
    expect(field.width).toBeGreaterThan(gallery.width * .78);
    await editor.fill('A surprise visit');
    await button(other, 'Save page').click();
    await expect(button(other, 'Edit page')).toBeVisible();
    await expect.soft(button(other, 'Confirm delete')).toHaveCount(0, { timeout: 1000 });
    await button(page, 'Confirm delete').click();
    await expect(page.getByText(/Story changed/)).toBeVisible({ timeout: 3000 });
    await button(page, 'Back to editing').click();
    await button(page, 'My Fjordfall Album').click();
    await button(page, 'Read story').click();
    await expect(page.getByText('A surprise visit')).toBeVisible();
    await button(page, 'Guest copy').click();
    await page.getByLabel('Include page 1').check();
    await button(other, 'Edit page').click();
    await button(other, 'Remove page').click();
    await expect(button(other, 'Add to story')).toBeVisible();
    await button(page, 'Download 1 page').click();
    await expect(page.getByText(/Story changed/)).toBeVisible();
});

test('offline guest copy contains only the selected pages in order, as inert captions', async ({ page }) => {
    await openCamera(page);
    for (const caption of ['Private', '<img src=x> & sea', 'Last']) {
        await button(page, 'Save to album').click();
        await button(page, 'Add to story').click();
        await page.getByLabel('Page caption').fill(caption);
        await button(page, 'Save page').click();
        await expect(button(page, 'Edit page')).toBeVisible();
        if (caption !== 'Last') {
            await button(page, 'Back to editing').click();
        }
    }
    await page.context().setOffline(true);
    await button(page, 'Read story').click();
    await button(page, 'Guest copy').click({ timeout: 2500 });
    await page.getByLabel('Include page 2').check();
    await page.getByLabel('Include page 3').check();
    await picture(page, 'guest-selection');
    const pending = page.waitForEvent('download');
    await button(page, 'Download 2 pages').click();
    const download = await pending;
    const html = await readFile(await download.path(), 'utf8');
    expect(html).not.toContain('Private');
    expect(html).not.toContain('<script');
    const guest = await page.context().newPage();
    await guest.setContent(html);
    await expect(guest.locator('figcaption')).toHaveText(['<img src=x> & sea', 'Last']);
    await expect(guest.locator('img')).toHaveCount(2);
    expect(
        await guest.locator('img').evaluateAll((images) =>
            images.every((image) => image instanceof HTMLImageElement && image.naturalWidth > 0)
        )
    ).toBe(
        true
    );
    await expect(guest.locator('a, button, form')).toHaveCount(0);
    await guest.close();
    await button(page, 'Back to story').click();
    await expect(page.getByText('Private', { exact: true })).toBeVisible();
});

test('a full album keeps the drawing and its previous postcards', async ({ page }) => {
    await page.goto('/');
    for (
        const action of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Home screen',
            'My library',
            'Keep as version',
            'Turntable'
        ]
    ) {
        await button(page, action).click();
    }
    for (let count = 1; count <= 8; count++) {
        await button(page, 'Save to album').click();
        await expect(page.getByText('1 / ' + count, { exact: true })).toBeVisible();
        await button(page, 'Back to editing').click();
    }
    await button(page, 'Save to album').click();
    await expect(page.getByText(/Album limit reached/)).toBeVisible();
    await button(page, 'Back to editing').click();
    await button(page, 'Back to library').click();
    await page.reload();
    for (const action of ['My library', 'Turntable', 'My Fjordfall Album']) {
        await button(page, action).click();
    }
    await expect(page.getByText('1 / 8', { exact: true })).toBeVisible();
    await button(page, 'Back to editing').click();
    await expect(page.getByLabel('Portrait preview')).toBeVisible();
});
