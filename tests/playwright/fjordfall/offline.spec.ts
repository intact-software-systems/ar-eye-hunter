import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';
import { build, preview } from 'vite';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('reopen offline, round a striped fish with an open tail and edit it after release', async ({ page, context, hasTouch }) => {
    await context.route('**/index.html', (route) => route.fulfill({ status: 307, headers: { location: '/' } }));
    await page.goto('/');
    await expect(button(page, 'Start drawing')).toBeVisible();
    await page.reload();
    await expect(button(page, 'Start drawing')).toBeVisible();
    await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active))
        .toBe(true);
    const files = await page.evaluate(async () =>
        (await Promise.all(
            (await caches.keys()).map(async (name) =>
                (await (await caches.open(name)).keys()).map((request) => new URL(request.url).pathname)
            )
        )).flat()
    );
    expect(files).toContain('/');
    expect(files.every((file) => file === '/' || file.startsWith('/assets/'))).toBe(true);
    await page.close();
    await context.setOffline(true);
    const game = await context.newPage();
    await game.emulateMedia({ reducedMotion: 'reduce', contrast: 'more' });
    await game.goto('/');
    await button(game, 'Start drawing').click();
    await button(game, 'Draw mine').click();
    const box = (await game.getByLabel('Drawing canvas').boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    async function stroke(path: number[][]) {
        for (const [index, [x, y]] of path.entries()) {
            await game.mouse.move(
                box.x + box.width / 2 + (x - 31.5) * cell,
                box.y + box.height / 2 + (y - 31.5) * cell
            );
            if (index === 0) {
                await game.mouse.down();
            }
        }
        await game.mouse.up();
    }

    await button(game, 'Pencil').click();
    await button(game, 'Colour #cc4144').click();
    await stroke([
        [9, 32],
        [15, 25],
        [24, 21],
        [34, 22],
        [44, 29],
        [55, 21],
        [55, 43],
        [44, 35],
        [34, 42],
        [24, 43],
        [15, 39],
        [9, 32]
    ]);
    await stroke([[44, 29], [44, 35]]);
    await button(game, 'Colour #202737').click();
    await stroke([[17, 30], [18, 30]]);
    await button(game, 'Colour #5d83da').click();
    await stroke([[29, 25], [29, 39]]);
    await stroke([[34, 26], [34, 38]]);
    await picture(game, 'outline');
    await button(game, 'Make 3D').click();
    await button(game, 'More shapes').click();
    await expect(button(game, 'Soft')).toHaveAttribute('aria-pressed', 'true');
    await picture(game, 'suggestion');
    const canvas = game.getByLabel('Creation workshop', { exact: true });
    const soft = await canvas.screenshot();
    for (const profile of ['Blocky', 'Solid']) {
        await button(game, profile).click();
        if (profile === 'Blocky') {
            await expect(button(game, 'Fill')).toBeDisabled();
            await expect(game.getByText(/Tap a region to change it/)).toHaveCount(0);
            await expect(game.getByText(/Soft or Solid to fill/)).toBeVisible();
        }
        await expect.poll(async () => soft.equals(await canvas.screenshot())).toBe(false);
        await picture(game, profile);
    }
    await button(game, 'Soft').click();
    await game.getByLabel('Fill colour').selectOption({ label: 'Gold · Paint' });
    const map = game.getByLabel('Tap a region', { exact: true });
    const bounds = (await map.boundingBox())!;
    const position = { x: bounds.width * .8, y: bounds.height * .5 };
    if (hasTouch) {
        await map.tap({ position });
    }
    else {
        await map.click({ position });
    }
    await button(game, 'Keep open').click();
    await button(game, 'Undo choice').press('Enter');
    await expect(button(game, 'Fill')).toHaveAttribute('aria-pressed', 'true');
    await button(game, 'Keep open').click();
    const depth = game.getByRole('slider', { name: /^Depth/ });
    await expect(depth).toHaveValue('6');
    await button(game, 'Round depth').click();
    await expect(depth).toHaveValue('16');
    await depth.press('ArrowLeft');
    await expect(depth).toHaveValue('15');
    await button(game, 'Undo choice').click();
    await expect(depth).toHaveValue('16');
    for (const angle of ['Side', 'Top', '3D', 'Front']) {
        await button(game, 'Camera').click();
        await button(game, angle).click();
        await button(game, 'Done').click();
        await expect(game.getByLabel('Camera view', { exact: true })).toHaveText(angle === 'Side' ? 'Right' : angle);
        await picture(game, 'open-tail-' + angle);
    }
    for (
        const name of [
            'Use shape',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago',
            'Release fish',
            'Edit fish',
            'Powers'
        ]
    ) {
        await button(game, name).click();
    }
    await game.getByLabel('Personality').selectOption('Playful');
    await button(game, 'Apply changes').click();
    await expect(button(game, 'Saved')).toBeVisible();
    const placed = (await worldFile(game)).world.objects[0].sketch;
    function column(x: number, y: number) {
        const pixel = y * 64 + x;
        return Array.from({ length: placed.depth }, (_, z) => placed.overrides[z * 4096 + pixel] ?? placed.grid[pixel]);
    }
    expect(placed.depth).toBe(16);
    expect(column(24, 32)).toEqual(Array(16).fill(2));
    expect(column(17, 30).filter(Boolean).at(-1)).toBe(14);
    expect(column(29, 32).filter(Boolean).at(-1)).toBe(6);
    expect(column(34, 32).filter(Boolean).at(-1)).toBe(6);
    expect(column(51, 32).filter(Boolean)).toEqual([]);
    expect(column(55, 32).filter(Boolean).length).toBeLessThan(6);
    expect(column(55, 32)).toContain(4);
    expect(column(56, 32).filter(Boolean)).toEqual([]);
    await game.reload();
    const { world } = await worldFile(game);
    expect(world.terrain?.landscape).toBe('Archipelago');
    expect(world.objects[0].swim?.personality).toBe('Playful');
    expect(world.objects[0].sketch).toEqual(placed);
});

test('play without a missing offline landmark model and load it again after reconnecting', async ({ page, context }) => {
    await page.goto('/');
    await expect(button(page, 'Start drawing')).toBeVisible();
    const model = await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
        const name = (await caches.keys()).find((key) => key.startsWith('fjordfall-shell-'));
        if (!name) {
            throw new Error('Missing offline shell');
        }
        const shell = await caches.open(name);
        const landmark = (await shell.keys()).find((file) => file.url.includes('/assets/fjord-landmarks.'));
        if (!landmark || !await shell.delete(landmark)) {
            throw new Error('Cannot evict the landmark model');
        }
        return landmark.url;
    });
    await page.close();
    await context.setOffline(true);
    const game = await context.newPage();
    const errors: string[] = [];
    game.on('pageerror', (error) => errors.push(error.message));
    await game.goto('/');
    await button(game, 'Choose world').click();
    await button(game, 'Grasslands').click();
    await expect(button(game, 'Edit world')).toBeVisible();
    await button(game, 'Edit world').click();
    await expect(button(game, 'Enter world')).toBeVisible();
    expect(errors).toEqual([]);

    await context.setOffline(false);
    const recovered = game.waitForResponse(model);
    await game.reload();
    await button(game, 'Enter world').click();
    expect((await recovered).ok()).toBe(true);
    await expect(button(game, 'Edit world')).toBeVisible();
    expect(errors).toEqual([]);
});

test(
    'an update takes unchanged files from the installed copy, and a failed one leaves that copy playable',
    async ({ page, context }, info) => {
        test.skip(
            info.project.name !== 'desktop',
            'Only Chromium can empty its HTTP cache, and one screen size proves it.'
        );
        const app = {
            root: join(import.meta.dirname, '../../../apps/fjordfall'),
            logLevel: 'error' as const,
            build: { outDir: info.outputPath('dist') }
        };
        await build(app);
        const downloads: string[] = [];
        let pageMissing = false;
        const server = await preview({
            ...app,
            preview: { host: '127.0.0.1', port: 0, proxy: {} },
            plugins: [{
                name: 'count-downloads',
                configurePreviewServer({ middlewares }) {
                    middlewares.use((request, response, next) => {
                        downloads.push(request.url ?? '');
                        if (pageMissing && request.url === '/') {
                            response.writeHead(503).end();
                            return;
                        }
                        next();
                    });
                }
            }]
        });
        try {
            const [address] = server.resolvedUrls!.local;
            await page.goto(address);
            await expect(button(page, 'Start drawing')).toBeVisible();
            await page.evaluate(async () => {
                await navigator.serviceWorker.ready;
            });
            await build({
                ...app,
                plugins: [{
                    name: 'next-release',
                    transformIndexHtml: (html) => html.replace('</title>', ' · next release</title>')
                }]
            });
            await (await context.newCDPSession(page)).send('Network.clearBrowserCache');
            downloads.length = 0;
            const installed = await page.evaluate(() => caches.keys());

            pageMissing = true;
            expect(await installUpdate(page)).toBe('redundant');
            expect(await page.evaluate(() => caches.keys())).toEqual(installed);
            await context.setOffline(true);
            await page.reload();
            await expect(button(page, 'Start drawing')).toBeVisible();
            await expect(page).not.toHaveTitle(/next release/);

            await context.setOffline(false);
            pageMissing = false;
            expect(await installUpdate(page)).toBe('installed');
            expect(downloads.filter((path) => path.startsWith('/assets/'))).toEqual([]);
            await page.close();
            await context.setOffline(true);
            const updated = await context.newPage();
            await updated.goto(address);
            await expect(updated).toHaveTitle(/next release/);
            await expect(button(updated, 'Start drawing')).toBeVisible();
        }
        finally {
            await server.close();
        }
    }
);

/** Resolves with the state in which the update's install ends: `installed` or `redundant`. */
function installUpdate(page: Page) {
    return page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        const ended = new Promise<ServiceWorkerState>((resolve) => {
            registration.addEventListener('updatefound', () => {
                const worker = registration.installing;
                worker?.addEventListener('statechange', () => resolve(worker.state), { once: true });
            }, { once: true });
        });
        await registration.update();
        return ended;
    });
}
