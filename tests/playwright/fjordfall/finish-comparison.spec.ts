import {
    expect,
    test,
    type Page
} from '@playwright/test';
import sharp from 'sharp';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

const styles = ['Clay', 'Carved wood', 'Polished', 'Plush'];

async function inspectControls(page: Page) {
    await expect(page.getByRole('dialog', { name: 'Magic paint' })).toBeInViewport({ ratio: 1 });
    for (const name of [...styles, 'Day', 'Night', 'Turn view', 'Keep paint']) {
        const control = button(page, name);
        await expect(control).toBeInViewport({ ratio: 1 });
        const bounds = (await control.boundingBox())!;
        expect(Math.min(bounds.width, bounds.height), name).toBeGreaterThanOrEqual(44);
    }
}

async function trout(page: Page, name: string) {
    const preview = page.getByLabel('Magic paint preview');
    const frame = await preview.screenshot({ path: test.info().outputPath(name + '.png'), scale: 'css' });
    const { data, info } = await sharp(frame).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let left = info.width, right = 0;
    for (let i = 0; i < data.length; i += 3) {
        if (data[i] > data[i + 2] + 30 && data[i] > data[i + 1] + 15) {
            const x = i / 3 % info.width;
            left = Math.min(x, left);
            right = Math.max(x, right);
        }
    }
    expect(right - left, name).toBeGreaterThan(info.width * .4);
    return data;
}

function difference(first: Buffer, second: Buffer) {
    expect(first.length).toBe(second.length);
    let changed = 0;
    for (let i = 0; i < first.length; i += 3) {
        if (Math.abs(first[i] - second[i]) > 5 && first[i] > first[i + 2] + 30) {
            changed++;
        }
    }
    return changed;
}

async function captureDistinctFinish(page: Page, name: string, frames: Map<string, Buffer>) {
    const frame = await trout(page, name);
    for (const [previous, other] of frames) {
        expect(difference(other, frame), previous + ' vs ' + name).toBeGreaterThan(20);
    }
    frames.set(name, frame);
}

async function openTroutPaint(page: Page) {
    for (
        const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Shape', 'Smooth', 'Paint', 'Magic paint']
    ) {
        await button(page, name).click();
    }
}

async function verifySavedFinish(page: Page, style: string) {
    await button(page, 'Keep paint').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const item = (await worldFile(page)).world.objects[0];
    expect(item.surface).toBe('Smooth');
    expect(item.paintProperties?.[3]?.style).toBe(style);
    expect(item.sketch.overrides).toEqual({});
}

test('try five distinct textures on a turned smooth trout and keep the metal plates', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await openTroutPaint(page);
    await page.getByLabel('Paint colour').selectOption({ label: 'Orange · Paint' });
    await button(page, 'Turn view').click();
    const frames = new Map([['Original', await trout(page, 'Original')]]);
    for (const style of ['Scales', 'Fur', 'Feathers', 'Flowers', 'Plates']) {
        const choice = button(page, style);
        await choice.click();
        await expect(choice).toHaveAttribute('aria-pressed', 'true');
        await captureDistinctFinish(page, style, frames);
    }
    await picture(page, 'paint-options');
    await verifySavedFinish(page, 'Plates');
});

for (const quality of ['Low', 'High']) {
    test('compare a trout by day and night offline on ' + quality, async ({ page, context, hasTouch }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width: 320, height: 568 });
        await page.goto('/');
        await page.evaluate(async () => {
            await navigator.serviceWorker.ready;
            for (const name of await caches.keys()) {
                const cache = await caches.open(name);
                for (const request of await cache.keys()) {
                    if (request.url.endsWith('.glb')) {
                        await cache.delete(request);
                    }
                }
            }
        });
        await context.setOffline(true);
        await page.reload();
        await button(page, 'Settings').click();
        await page.getByLabel('Graphics quality').selectOption(quality);
        if (quality === 'Low') {
            await page.getByLabel('Interface theme').selectOption('High contrast');
        }
        await button(page, 'Close').click();
        await openTroutPaint(page);
        await picture(page, 'open');
        await inspectControls(page);
        await expect(button(page, 'Resume preview')).toBeVisible();
        await expect(button(page, 'Compare')).toHaveAttribute('aria-pressed', 'false');
        await page.getByLabel('Paint colour').selectOption({ label: 'Orange · Paint' });
        const frames = new Map<string, Buffer>();
        for (const light of ['Day', 'Night']) {
            await button(page, light).click();
            for (const style of styles) {
                const choice = button(page, style);
                if (hasTouch) {
                    await choice.tap();
                }
                else {
                    await choice.press('Enter');
                }
                await expect(choice).toHaveAttribute('aria-pressed', 'true');
                await expect(button(page, light)).toHaveAttribute('aria-pressed', 'true');
                await captureDistinctFinish(page, light + '-' + style, frames);
            }
        }
        await button(page, 'Turn view').press('Enter');
        const turned = await trout(page, 'turned');
        expect(difference(frames.get('Night-Plush')!, turned)).toBeGreaterThan(100);
        await page.setViewportSize({ width: 568, height: 320 });
        await picture(page, 'landscape');
        await inspectControls(page);
        await button(page, 'Carved wood').click();
        await verifySavedFinish(page, 'Carved wood');
    });
}

test('compare the original silhouette, keep a feathered region and undo both together', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await openTroutPaint(page);
    await page.getByLabel('Paint colour').selectOption({ label: 'Orange · Paint' });
    const original = await trout(page, 'paper');
    await button(page, 'Crisp edges').click({ timeout: 1800 });
    await button(page, 'Feathers').click();
    const changed = await trout(page, 'wings');
    expect(difference(original, changed)).toBeGreaterThan(100);
    await button(page, 'See original').click();
    await expect(button(page, 'Keep paint')).toBeDisabled();
    expect(difference(original, await trout(page, 'before'))).toBeLessThan(20);
    await button(page, 'See original').click();
    await button(page, 'Keep paint').click();
    await button(page, 'Undo').click();
    await button(page, 'Magic paint').click();
    await expect(button(page, 'Soft joins')).toHaveAttribute('aria-pressed', 'true');
    await page.getByLabel('Paint colour').selectOption({ label: 'Orange · Paint' });
    await expect(button(page, 'Feathers')).toHaveAttribute('aria-pressed', 'false');
});
