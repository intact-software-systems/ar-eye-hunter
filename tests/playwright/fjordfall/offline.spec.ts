import { expect, test } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

test('reopen offline, draw an original swimmer and edit it after release', async ({ page, context }) => {
    await page.goto('/');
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
    expect(files).toContain('/index.html');
    expect(files.every((file) => file === '/index.html' || file.startsWith('/assets/'))).toBe(true);
    await page.close();
    await context.setOffline(true);
    const game = await context.newPage();
    await game.goto('/');
    await button(game, 'Start drawing').click();
    await button(game, 'Trace one').click();
    const box = (await game.getByLabel('Drawing canvas').boundingBox())!;
    const strokes = [
        [.27, .52],
        [.42, .41],
        [.56, .41],
        [.66, .5],
        [.78, .4],
        [.78, .61],
        [.66, .5],
        [.54, .59],
        [.39, .59],
        [.27, .52]
    ];
    for (const [i, [x, y]] of strokes.entries()) {
        await game.mouse.move(box.x + x * box.width, box.y + y * box.height);
        if (i === 0) {
            await game.mouse.down();
        }
    }
    await game.mouse.up();
    for (
        const name of [
            'Make 3D',
            'Bring to life',
            'Swim',
            'Choose world',
            'Archipelago',
            'Release fish',
            'Edit fish',
            'Life'
        ]
    ) {
        await button(game, name).click();
    }
    await game.getByLabel('Personality').selectOption('Playful');
    await button(game, 'Apply changes').click();
    await expect(button(game, 'Saved')).toBeVisible();
    await game.reload();
    const { world } = await worldFile(game);
    expect(world.terrain?.landscape).toBe('Archipelago');
    expect(world.objects[0].swim?.personality).toBe('Playful');
    expect(world.objects[0].sketch.grid.filter(Boolean).length).toBeGreaterThan(30);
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
