import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, type Page } from '@playwright/test';
import { build } from 'vite';

import { appRoot, test } from './library-test.ts';

const games = [
    { name: 'Mancala', human: 'Amber', covered: false },
    { name: 'Checkers', human: 'Ivory', covered: false },
    { name: 'Black Hole', human: 'Blue', covered: false },
    { name: 'Nine Men’s Morris', human: 'Onyx', covered: false },
    { name: 'Reversi', human: 'White', covered: false },
    { name: 'Four in a Row', human: 'Gold', covered: false },
    { name: 'Chess', human: 'Black', covered: false },
    { name: 'Hnefatafl', human: 'Defenders', covered: false },
    { name: 'Backgammon', human: 'Onyx', covered: false },
    { name: 'Ludo', human: 'Gold', covered: false },
    { name: 'Stigespill Classic', human: 'Blue', covered: false },
    { name: 'Stigespill Tactical', human: 'Blue', covered: false },
    { name: 'Sugoroku', human: 'Blue', covered: false },
    { name: 'Harbor Tiles', human: 'Blue', covered: false },
    { name: 'Festival Faces', human: 'Blue', covered: true },
    { name: 'Ridge Lines', human: 'Blue', covered: false },
    { name: 'Night Market', human: 'Blue', covered: false },
    { name: 'Waypoints', human: 'Blue', covered: true },
    { name: 'Lantern Case', human: 'Blue', covered: true },
    { name: 'Word Ferries', human: 'Blue', covered: true },
    { name: 'Signal Runs', human: 'Blue', covered: true },
    { name: 'Mist Patrol', human: 'Blue', covered: true },
    { name: 'Chinese Checkers', human: 'Ocean', covered: false },
    { name: 'Battleship', human: 'Gold', covered: true },
    { name: 'Dominoes', human: 'Ivory', covered: true },
    { name: '9×9 Go', human: 'White', covered: false },
    { name: 'Hex', human: 'Blue', covered: false },
    { name: 'Shogi', human: 'Gote', covered: false },
    { name: '13×13 Go', human: 'White', covered: false },
    { name: 'Xiangqi', human: 'Black', covered: false },
    { name: '19×19 Go', human: 'White', covered: false }
];

test('every installed game can play a Computer turn after reopening offline', async ({ installedPhone: page }) => {
    test.setTimeout(90000);
    await page.context().setOffline(true);
    await page.reload();
    const library = page.getByRole('region', { name: 'All games' });
    for (const { name, human } of games) {
        await test.step(name, async () => {
            const level = name === 'Mancala' ? 'Expert' : 'Easy';
            await library.getByText(name, { exact: true }).click();
            await page.getByRole('button', { name: level, exact: true }).click();
            await page.getByRole('button', { name: human, exact: true }).click();
            await page.getByRole('button', { name: /Start game/ }).click();
            await expect(page.getByText('You · ' + human, { exact: true })).toBeVisible();
            await expect(page.getByText('Computer (' + level + ')')).toBeVisible();

            const moves = page.getByRole('list', { name: 'Moves' }).getByRole('listitem');
            const status = page.getByRole('status');
            if (name === 'Backgammon') {
                // The opening dice decide who starts. Onyx may have to play before the worker can reply.
                await expect(status).toContainText('Your turn');
                if (await moves.count() === 0) {
                    const available = page.getByRole('button', { name: / available$/ }).first();
                    for (let press = 0; press < 4 && await moves.count() === 0; press++) {
                        await available.press('Enter');
                    }
                    await expect(moves.nth(1)).toBeVisible();
                }
            }
            await expect(moves.first()).toHaveText(name === 'Mancala' ? /^Pit [1-6]$/ : /\S/);
            // A five-tile run can empty Red's rack on the first deal.
            await expect(status).toContainText(
                name === 'Signal Runs' ? /Your turn|Red emptied their rack/ : 'Your turn'
            );
            await page.getByRole('button', { name: 'Game library' }).click();
            await expect(library).toBeVisible();
        });
    }
});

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
    const libraryCards = reopened.getByRole('region', { name: 'All games' });
    for (const { name, covered } of games) {
        await test.step(name, async () => {
            await libraryCards.getByText(name, { exact: true }).click();
            await reopened.getByRole('button', { name: 'Same Screen', exact: true }).click();
            await reopened.getByRole('button', { name: /Start game/ }).click();
            if (covered) {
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
