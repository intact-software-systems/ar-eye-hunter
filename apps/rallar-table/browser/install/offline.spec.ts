import { expect, test } from '@playwright/test';
import { build, preview } from 'vite';

test(
    'a production install reopens a playable library offline and recovers after cache eviction',
    async ({ page, context }, testInfo) => {
        test.setTimeout(90000);
        const outDir = testInfo.outputPath('dist');
        await build({ build: { outDir }, logLevel: 'error' });
        const server = await preview({
            logLevel: 'silent',
            build: { outDir },
            preview: { host: '127.0.0.1', port: 0, proxy: {} }
        });
        try {
            const launch = server.resolvedUrls?.local[0];
            if (!launch) {
                throw new Error('No local preview URL');
            }
            await page.goto(launch + '?source=private');
            await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
            await page.evaluate(async () => {
                await navigator.serviceWorker.ready;
            });
            await page.reload();
            await page.evaluate(async () => {
                await fetch('/api/config');
            });
            const urls = await page.evaluate(async () => {
                const paths: string[] = [];
                for (const name of await caches.keys()) {
                    const cache = await caches.open(name);
                    for (const request of await cache.keys()) {
                        paths.push(request.url);
                    }
                }
                return paths;
            });
            expect(urls).toContain(launch);
            for (const url of urls) {
                expect(url.startsWith(launch)).toBe(true);
                expect(url.slice(launch.length)).toMatch(
                    /^(?:assets\/[^?]+\.(js|css)|[a-z0-9-]+\.(webp|png|webmanifest))?$/
                );
            }
            await page.close();

            await context.setOffline(true);
            const reopened = await context.newPage();
            await reopened.goto(launch);
            await expect(reopened.locator('body')).toContainText('Game library');
            await reopened.getByRole('button', { name: /Four in a Row/ }).click();
            await reopened.getByRole('button', { name: 'Same Screen', exact: true }).click();
            await reopened.getByRole('button', { name: /Start game/ }).click();
            await reopened.getByRole('button', { name: /^Column 1 / }).click();
            await expect(reopened.getByRole('listitem')).toHaveCount(1);

            await reopened.evaluate(async () => {
                for (const name of await caches.keys()) {
                    await caches.delete(name);
                }
            });
            await reopened.close();
            const evicted = await context.newPage();
            await evicted.goto(launch);
            await expect(evicted.getByRole('heading', { name: /offline/i })).toBeVisible();
            await context.setOffline(false);
            await evicted.getByRole('button', { name: 'Retry' }).click();
            await expect(evicted.getByRole('heading', { name: 'Game library' })).toBeVisible();
            await expect.poll(() => evicted.evaluate(async () => !!await caches.match('/'))).toBe(true);
            await context.setOffline(true);
            await evicted.reload();
            await expect(evicted.getByRole('heading', { name: 'Game library' })).toBeVisible();
        }
        finally {
            await server.close();
        }
    }
);
