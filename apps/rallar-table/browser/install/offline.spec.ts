import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, type Page } from '@playwright/test';
import { build } from 'vite';

import { checkersTitle } from '../players.ts';
import { appRoot, test } from './library-test.ts';

const games = [
    checkersTitle,
    /Black Hole/,
    /Nine Men’s Morris/,
    /Reversi/,
    /Four in a Row/,
    /Chess/,
    /Hnefatafl/,
    /Backgammon/,
    /Mancala/,
    /Ludo/,
    /Stigespill Classic/,
    /Stigespill Tactical/,
    /Sugoroku/,
    /Harbor Tiles/,
    /Festival Faces/,
    /Ridge Lines/,
    /Night Market/,
    /Waypoints/,
    /Lantern Case/,
    /Word Ferries/,
    /Signal Runs/,
    /Mist Patrol/,
    /Chinese Checkers/,
    /Battleship/,
    /Dominoes/,
    /(?<!1)9×9 Go/,
    /Hex/,
    /Shogi/,
    /13×13 Go/,
    /Xiangqi/,
    /19×19 Go/
];

test(
    'a production install reopens a playable library offline and recovers after cache eviction',
    async ({ page, context, library }) => {
        test.setTimeout(90000);
        const { launch } = library;
        await page.goto(launch + '?source=private');
        await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
        await page.evaluate(async () => {
            await navigator.serviceWorker.ready;
        });
        await page.reload();
        await page.evaluate(async () => {
            await fetch('/api/config');
        });
        const urls = await readLibraryUrls(page);
        expect(urls).toContain(launch);
        for (const url of urls) {
            expect(url.startsWith(launch)).toBe(true);
            expect(url.slice(launch.length)).toMatch(
                /^(?:assets\/[^?]+\.(js|css)|[a-z0-9-]+\.(webp|png|svg|webmanifest))?$/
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
        await reopened.getByRole('button', { name: 'Game library' }).click();
        await reopened.getByRole('button', { name: 'Leave', exact: true }).click();
        await reopened.getByRole('button', { name: 'Sugoroku' }).click();
        await reopened.getByRole('button', { name: /Start game/ }).click();
        await reopened.getByRole('button', { name: 'Roll die' }).click();
        await reopened.getByRole('button', { name: /River →/ }).click();
        await expect(reopened.getByRole('listitem')).toHaveCount(4);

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
);

test('an install downloads each file once and an update only what changed', async ({ installedPhone, library }) => {
    test.setTimeout(90000);
    const { downloads, outDir } = library;
    const firstVisit = downloads.splice(0);
    expect(firstVisit.filter((path, index) => firstVisit.indexOf(path) !== index)).toEqual([]);
    const kept = (await readLibraryUrls(installedPhone)).map((url) => new URL(url).pathname);
    expect(firstVisit).toEqual(expect.arrayContaining(kept));

    await buildNextRelease(outDir);
    expect(await installUpdate(installedPhone)).toBe('installed');
    expect(downloads.filter((path) => kept.includes(path))).toEqual(['/']);
});

test('a damaged release keeps the previous library playable offline', async ({ page, context, library }) => {
    test.setTimeout(90000);
    const { launch, outDir } = library;
    await page.goto(launch);
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await expect.poll(() => page.evaluate(async () => !!await caches.match('/'))).toBe(true);

    await buildNextRelease(outDir);
    await writeFile(join(outDir, 'chess.webp'), 'incomplete');
    expect(await installUpdate(page)).toBe('redundant');
    await page.close();
    await context.setOffline(true);
    const reopened = await context.newPage();
    await reopened.goto(launch);
    await expect(reopened.getByRole('heading', { name: 'Game library' })).toBeVisible();
    for (const game of games) {
        await test.step(game.source, async () => {
            await reopened.getByRole('button', { name: game }).click();
            await reopened.getByRole('button', { name: 'Same Screen', exact: true }).click();
            await reopened.getByRole('button', { name: /Start game/ }).click();
            if (
                game.test('Mist Patrol') || game.test('Festival Faces') || game.test('Waypoints') ||
                game.test('Lantern Case') || game.test('Word Ferries') || game.test('Signal Runs') ||
                game.test('Battleship') ||
                game.test('Dominoes')
            ) {
                await reopened.getByRole('button', { name: /^Ready/ }).click();
            }
            await expect(reopened.getByRole('status')).toContainText(/Player [12]’s turn/);
            await reopened.getByRole('button', { name: 'Game library' }).click();
            await reopened.getByRole('button', { name: 'Leave', exact: true }).click();
        });
    }
});

/** Every file the installed library keeps for offline play: its page, scripts, pictures and manifest. */
function readLibraryUrls(page: Page) {
    return page.evaluate(async () => {
        const urls: string[] = [];
        for (const name of await caches.keys()) {
            const cache = await caches.open(name);
            urls.push(...(await cache.keys()).map((request) => request.url));
        }
        return urls;
    });
}

async function buildNextRelease(outDir: string) {
    await build({
        root: appRoot,
        build: { outDir },
        logLevel: 'error',
        plugins: [{ name: 'next-release', transformIndexHtml: (html) => html + '<!-- updated -->' }]
    });
}

async function installUpdate(page: Page) {
    return page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        const update = new Promise<ServiceWorkerState>((resolve) => {
            registration.addEventListener('updatefound', () => {
                const worker = registration.installing;
                worker?.addEventListener('statechange', () => {
                    if (worker.state === 'installed' || worker.state === 'redundant') {
                        resolve(worker.state);
                    }
                });
            }, { once: true });
        });
        await registration.update();
        return update;
    });
}
