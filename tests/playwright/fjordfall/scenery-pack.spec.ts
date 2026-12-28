import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    changePlaySpeed,
    picture
} from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

const flowers = /\/fjord-alpine\.[^/]+\.glb$/;

async function captureMeadow(page: Page, name: string) {
    await expect(button(page, 'Edit world')).toBeVisible();
    await page.evaluate(async () => {
        for (let frame = 0; frame < 16; frame++) {
            await new Promise(requestAnimationFrame);
        }
    });
    await picture(page, name);
    await changePlaySpeed(page, '0');
    await button(page, 'Photo mode').click();
    const petals = await page.getByLabel('Photo preview').evaluate((canvas: HTMLCanvasElement) => {
        // The foreground clump changes from blue flowers to pink bells. Ignore distant scenery.
        const { width, height } = canvas;
        const pixels = canvas.getContext('2d')!.getImageData(0, height / 2, width, height / 4).data;
        let blue = 0;
        let pink = 0;
        for (let i = 0; i < pixels.length; i += 4) {
            const red = pixels[i];
            const green = pixels[i + 1];
            const violet = pixels[i + 2];
            if (violet > red * 1.5 && violet > green * 1.2) {
                blue++;
            }
            if (red > green * 1.5 && violet > green * 1.3 && red > violet) {
                pink++;
            }
        }
        return { blue, pink };
    });
    await button(page, 'Back to freeze').click();
    await button(page, 'Resume').click();
    await button(page, 'Edit world').click();
    await openEditorSettings(page);
    return petals;
}

test('Alpine Flowers is optional, sized before download and removable offline in the same meadow', async ({ page, context }) => {
    const requests: string[] = [];
    context.on('request', (request) => {
        if (flowers.test(request.url())) {
            requests.push(request.url());
        }
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Graphics quality').selectOption('High');
    const label = page.getByText(/Alpine Flowers · [0-9]+\.[0-9] kB/);
    const download = button(page, 'Download Alpine Flowers');
    await expect(download).toBeEnabled();
    await download.scrollIntoViewIfNeeded();
    await expect(label).toBeInViewport();
    const size = await label.innerText();
    await picture(page, 'optional-scenery');
    await button(page, 'Close').click();
    await button(page, 'Choose world').click();
    await page.getByLabel('Meet residents').uncheck();
    await button(page, 'Grasslands').click();
    const original = await captureMeadow(page, 'base-meadow');
    expect(original.blue).toBeGreaterThan(30);
    expect(original.pink).toBe(0);
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    expect(requests).toEqual([]);

    const transfer = page.waitForResponse(flowers);
    await download.click();
    const response = await transfer;
    const bytes = (await response.body()).length;
    expect(size).toBe('Alpine Flowers · ' + (bytes / 1000).toFixed(1) + ' kB');
    await expect(page.getByText('Saved offline.', { exact: true })).toBeVisible();
    await picture(page, 'installed-scenery');
    const url = response.url();
    expect(
        await page.evaluate(async (url) => {
            for (const name of await caches.keys()) {
                const cache = await caches.open(name);
                const pack = await cache.match(url);
                if (pack && !await cache.match('/index.html')) {
                    return (await pack.arrayBuffer()).byteLength;
                }
            }
        }, url)
    ).toBe(bytes);

    await context.setOffline(true);
    await page.reload();
    await button(page, 'Enter world').click();
    const installed = await captureMeadow(page, 'alpine-meadow');
    expect(installed.pink).toBeGreaterThan(30);
    await button(page, 'Remove Alpine Flowers').click();
    await expect(download).toBeEnabled();
    expect(await page.evaluate(async (url) => !!await caches.match(url), url)).toBe(false);
    await button(page, 'Close').click();
    await button(page, 'Enter world').click();
    const removed = await captureMeadow(page, 'restored-meadow');
    expect(removed.blue).toBeGreaterThan(30);
    expect(removed.pink).toBe(0);
    expect(requests).toEqual([url]);
});

test('Alpine Flowers survives offline eviction of the base meadow and can still be removed', async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Graphics quality').selectOption('High');
    await button(page, 'Download Alpine Flowers').click();
    await expect(button(page, 'Remove Alpine Flowers')).toBeEnabled();
    await button(page, 'Close').click();
    await button(page, 'Choose world').click();
    await page.getByLabel('Meet residents').uncheck();
    await button(page, 'Grasslands').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await context.setOffline(true);
    await page.evaluate(async () => {
        for (const name of await caches.keys()) {
            const shell = await caches.open(name);
            const model = (await shell.keys()).find((entry) => entry.url.includes('/assets/fjord-meadow.'));
            if (model && await shell.delete(model)) {
                return model.url;
            }
        }
        throw new Error('Missing base meadow model');
    });
    await page.reload();
    await button(page, 'Enter world').click();
    const independent = await captureMeadow(page, 'alpine-without-base');
    expect(independent.pink).toBeGreaterThan(30);
    await button(page, 'Remove Alpine Flowers').click();
    await expect(button(page, 'Download Alpine Flowers')).toBeEnabled();
    await button(page, 'Close').click();
    await button(page, 'Enter world').click();
    const removed = await captureMeadow(page, 'fallback-meadow');
    expect(removed.pink).toBe(0);
});

test('a failed scenery download can be retried from Settings', async ({ page, context }) => {
    await page.goto('/');
    await button(page, 'Settings').click();
    const download = button(page, 'Download Alpine Flowers');
    await context.setOffline(true);
    await download.click();
    await expect(page.getByText(/Download failed/)).toBeVisible();
    await expect(download).toBeEnabled();
    await picture(page, 'scenery-retry');
    await context.setOffline(false);
    await download.click();
    await expect(button(page, 'Remove Alpine Flowers')).toBeEnabled();
});

for (const problem of ['previous version', 'damaged download']) {
    test('can remove Alpine Flowers offline after a ' + problem, async ({ page, context }) => {
        await page.goto('/');
        await button(page, 'Settings').click();
        const download = button(page, 'Download Alpine Flowers');
        const remove = button(page, 'Remove Alpine Flowers');
        await download.click();
        await expect(remove).toBeEnabled();
        await context.setOffline(true);
        await page.evaluate(async (problem) => {
            const cache = await caches.open('fjordfall-alpine');
            const [current] = await cache.keys();
            if (problem === 'previous version') {
                const saved = await cache.match(current);
                await cache.put('/assets/fjord-alpine.previous.glb', saved!);
                await cache.delete(current);
            }
            else {
                await cache.put(current, new Response('damaged'));
            }
        }, problem);
        await page.reload();
        await button(page, 'Settings').click();
        await expect(download).toBeEnabled();
        await expect(remove).toBeEnabled();
        await expect(page.getByText('Saved offline.', { exact: true })).toHaveCount(0);
        await remove.click();
        await expect(remove).toHaveCount(0);
        await expect(download).toBeEnabled();
        expect(await page.evaluate(async () => (await (await caches.open('fjordfall-alpine')).keys()).length)).toBe(0);
    });
}

test('Settings keeps Close reachable and puts optional scenery after device controls', async ({ page, browserName }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.goto('/');
    await button(page, 'Settings').click();
    const download = button(page, 'Download Alpine Flowers');
    await expect(download).toBeEnabled();
    await download.scrollIntoViewIfNeeded();
    await expect(button(page, 'Close')).toBeInViewport({ ratio: 1 });
    await expect(page.getByText('Not saved offline.')).toBeInViewport();
    await expect(page.getByRole('group', { name: 'Graphics' }).getByLabel('Graphics quality'))
        .toHaveAccessibleDescription(/this session/);
    await expect(page.getByRole('group', { name: 'Sound' }).getByRole('combobox', { name: 'Sound' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Accessibility' }).getByLabel('Interface theme')).toBeVisible();
    await expect(page.getByRole('group', { name: 'Workspace' }).getByRole('button', { name: 'Workspace layout' }))
        .toBeVisible();
    await expect(page.getByRole('group', { name: 'Touch controls' }).getByLabel('Left-handed play')).toBeVisible();
    await download.focus();
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab');
    await expect(button(page, 'Workspace layout')).toBeFocused();
});

test('Settings reports blocked storage without claiming that Alpine Flowers is absent', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(window, 'caches', { value: undefined });
    });
    await page.goto('/');
    await button(page, 'Settings').click();
    await expect(page.getByText('Could not check offline storage.')).toBeVisible();
});

test('Settings distinguishes a failed cache read from a missing download', async ({ page }) => {
    await page.goto('/');
    await blockCacheRead(page);
    await button(page, 'Settings').click();
    await expect(page.getByText('Could not check offline storage.')).toBeVisible();
    await expect(button(page, 'Remove Alpine Flowers')).toHaveCount(0);
});

test('Settings allows offline removal after a failed cache read when files are present', async ({ page, context }) => {
    await page.goto('/');
    await button(page, 'Settings').click();
    const remove = button(page, 'Remove Alpine Flowers');
    await button(page, 'Download Alpine Flowers').click();
    await expect(remove).toBeEnabled();
    await button(page, 'Close').click();
    await context.setOffline(true);
    await blockCacheRead(page);
    await button(page, 'Settings').click();
    await expect(remove).toBeEnabled();
    await expect(page.getByText(/Could not verify saved flowers/)).toBeVisible();
    await remove.click();
    await expect(remove).toHaveCount(0);
    expect(await page.evaluate(() => caches.has('fjordfall-alpine'))).toBe(false);
});

async function blockCacheRead(page: Page) {
    await page.evaluate(() => {
        const match = CacheStorage.prototype.match;
        CacheStorage.prototype.match = async function (request, options) {
            if (options?.cacheName === 'fjordfall-alpine') {
                throw new Error('Read denied');
            }
            return match.call(this, request, options);
        };
    });
    // WebKit may collect the caches wrapper before Settings opens.
    await page.requestGC();
}
