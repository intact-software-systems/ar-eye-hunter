import { expect, test } from '@playwright/test';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { setTimeout } from 'node:timers/promises';
import { gzipSync } from 'node:zlib';

import type { PreparedGameAssets } from '../../../scripts/prepare-game-assets/prepare-game-assets.ts';
import { button, drawBoot, worldFile } from './studio-controls.ts';

// Browser routing disables the HTTP cache. Count actual response bodies at the server instead.
async function startDownloadServer(origin: string, worker: 'install' | 'stall') {
    const transfers: { path: string; bytes: number; }[] = [];
    const server = createServer(async (request, response) => {
        const path = request.url ?? '/';
        if (!/^\/(index\.html|offline\.js|assets\/[\w.-]+)?$/.test(path)) {
            response.writeHead(404).end();
            return;
        }
        try {
            const asset = await fetch(new URL(path, origin));
            if (!asset.ok) {
                response.writeHead(asset.status).end();
                return;
            }
            const body = gzipSync(new Uint8Array(await asset.arrayBuffer()));
            transfers.push({ path, bytes: body.length });
            if (worker === 'stall' && path === '/offline.js') {
                return;
            }
            // A slow backdrop can still be in flight when the offline installer starts.
            if (asset.headers.get('content-type')?.startsWith('image/')) {
                await setTimeout(300);
            }
            response.writeHead(200, {
                'Content-Type': asset.headers.get('content-type') ?? 'application/octet-stream',
                'Content-Encoding': 'gzip',
                'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
            }).end(body);
        }
        catch {
            response.writeHead(502).end();
        }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') {
        server.close();
        throw new Error('Missing loopback port');
    }
    const url = 'http://127.0.0.1:' + address.port + '/';
    return {
        url,
        transfers,
        close() {
            server.close();
            server.closeAllConnections();
        }
    };
}

test(
    'measure the first visit and finish offline installation without repeated asset bodies',
    async ({ page, context, baseURL }, info) => {
        const { url, transfers, close } = await startDownloadServer(baseURL!, 'install');
        try {
            await page.goto(url);
            await expect(button(page, 'Start drawing')).toBeVisible();
            const lagoon = page.getByRole('img', { name: 'Fjordfall lagoon' });
            await expect(lagoon).toHaveJSProperty('naturalWidth', 1672);
            await expect(lagoon).toHaveJSProperty('naturalHeight', 941);
            await expect.poll(() =>
                page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active)
            ).toBe(true);
            const assets = transfers.map((file) => file.path).filter((path) => path.startsWith('/assets/'));
            const bytes = transfers.reduce((sum, file) => sum + file.bytes, 0);
            await info.attach('Cold visit', {
                body: JSON.stringify({ bytes, transfers }, null, 2),
                contentType: 'application/json'
            });
            info.annotations.push({ type: 'Cold visit', description: bytes + ' gzip response bytes' });
            expect(assets).toEqual([...new Set(assets)]);
            const index = new URL('../../../apps/fjordfall/.artifacts/game-assets/index.json', import.meta.url);
            const models: PreparedGameAssets['index'] = JSON.parse(await readFile(index, 'utf8'));
            const beacon = models['atlas-beacon'].map(({ file }) => '/assets/' + file);
            // Ultra, High and Medium load these three levels. Low uses the built-in light.
            const installed = beacon.filter((path) => assets.includes(path));
            expect(installed).toHaveLength(3);
            expect(installed).toEqual(beacon.slice(0, 3));
            for (const model of ['pip-kettle', 'pebble-eye']) {
                expect(assets.filter((path) => path.startsWith('/assets/' + model + '.')), model).toHaveLength(1);
            }
            expect(bytes, 'complete offline installation').toBeLessThan(2_000_000);
            await context.setOffline(true);
            await page.reload();
            await expect(lagoon).toHaveJSProperty('naturalWidth', 1672);
            await button(page, 'Start drawing').click();
            await expect(button(page, 'Draw mine')).toBeVisible();
        }
        finally {
            close();
        }
    }
);

test('open online even when the offline worker never responds', async ({ page, baseURL }) => {
    const { url, transfers, close } = await startDownloadServer(baseURL!, 'stall');
    try {
        await page.goto(url, { waitUntil: 'commit' });
        await expect(button(page, 'Start drawing')).toBeVisible({ timeout: 11000 });
        expect(transfers.some((file) => file.path === '/offline.js')).toBe(true);
    }
    finally {
        close();
    }
});

test('create, answer, play and return home offline after closing the installer', async ({ page, context }) => {
    await page.goto('/');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.close();
    await context.setOffline(true);
    const game = await context.newPage();
    await game.emulateMedia({ reducedMotion: 'reduce' });
    await game.goto('/');
    await expect(game.getByAltText('Fjordfall lagoon')).toHaveJSProperty('naturalWidth', 1672);
    await button(game, 'Start drawing').click();
    await button(game, 'Draw mine').click();
    await drawBoot(game);
    await button(game, 'More tools').click();
    await button(game, 'Pose').click();
    await game.keyboard.press('ArrowRight');
    await expect(game.getByText('Facing right')).toBeVisible();
    await button(game, 'Choose how to play').click();
    await button(game, 'Walk now').click();
    await expect(button(game, 'Exit Creation 1')).toBeVisible();
    await button(game, 'Edit world').click();
    await button(game, 'Worlds').click();
    await button(game, 'Home').click();
    await button(game, 'Continue').click();
    expect((await worldFile(game)).world.objects).toHaveLength(1);
});
