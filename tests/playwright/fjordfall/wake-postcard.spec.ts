import { expect, test, type Locator } from '@playwright/test';

import {
    button,
    drawBoot,
    loseGraphicsContext,
    picture,
    worldFile
} from './studio-controls.ts';

async function bootPixels(image: Locator) {
    return image.evaluate(async (node: HTMLImageElement) => {
        await node.decode();
        const canvas = document.createElement('canvas');
        const width = canvas.width = node.naturalWidth;
        const height = canvas.height = node.naturalHeight;
        const surface = canvas.getContext('2d')!;
        surface.drawImage(node, 0, 0);
        const pixels = surface.getImageData(0, 0, width, height).data;
        let gold = 0;
        for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i] > pixels[i + 1] + 15 && pixels[i + 1] > pixels[i + 2] + 20) {
                gold++;
            }
        }
        return { gold, png: canvas.toDataURL() };
    });
}

test('wake postcards survive replay, a changed drawing and an offline return', async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Wake up').click();
    await button(page, 'Turn left').click();
    await picture(page, 'paper-postcard');
    const save = button(page, 'Save to album');
    const album = button(page, 'My Fjordfall Album');
    for (const target of [save, album, button(page, 'Keep movement')]) {
        await expect(target).toBeInViewport({ ratio: .99, timeout: 3000 });
    }
    await save.click();
    const image = page.getByAltText('Saved postcard');
    await expect(image).toBeInViewport({ ratio: .99 });
    const still = await bootPixels(image);
    expect(still.gold).toBeGreaterThan(250);
    await expect(button(page, 'Add to story')).toBeInViewport({ ratio: .99, timeout: 2000 });
    await picture(page, 'still-postcard');
    await button(page, 'Back to editing').click();
    await button(page, 'Again').click();
    await button(page, 'Play preview').click();
    await button(page, 'Turn right').click();
    await save.click();
    await expect(page.getByText('1 / 2', { exact: true })).toBeVisible();
    const moving = await bootPixels(image);
    expect(moving.gold).toBeGreaterThan(250);
    expect(moving.png === still.png).toBe(false);
    await button(page, 'Back to editing').click();
    await button(page, 'Back to drawing').click();
    await button(page, 'Undo').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await button(page, 'Wake up').click();
    await album.click();
    await expect(page.getByText('1 / 2', { exact: true })).toBeVisible();
    await button(page, 'Next postcard').click();
    await expect.poll(async () => (await bootPixels(image)).png === still.png).toBe(true);
    await picture(page, 'offline-postcard');
    await button(page, 'Back to editing').click();
    await button(page, 'Back to drawing').click();
    expect((await worldFile(page)).world.objects).toEqual([]);
});

test('only a working Wake preview can save a frame and album keys edit the caption', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Wake up').click();
    const save = button(page, 'Save to album');
    await expect(save).toBeVisible();
    await page.getByLabel('Bob preview').evaluate(loseGraphicsContext);
    await expect(button(page, 'Retry preview')).toBeVisible();
    await expect(save).toBeHidden();
    await page.evaluate(() => document.dispatchEvent(new Event('recover')));
    await save.click();
    await expect(page.getByText('1 / 1', { exact: true })).toBeVisible();
    await button(page, 'Add to story').click();
    const caption = page.getByLabel('Page caption');
    await caption.fill('My bot');
    await caption.press('ArrowLeft');
    await caption.press('o');
    await expect(caption).toHaveValue('My boot');
    await button(page, 'Cancel').click();
    await button(page, 'Back to editing').click();
    await expect(page.getByText('Still pose')).toBeVisible();
});
