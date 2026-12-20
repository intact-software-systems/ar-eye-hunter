import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

for (const move of ['Swim', 'Walk', 'Fly']) {
    test('Wake and ' + move + ' with one moving copy after cancelling a first attempt', async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 568 });
        await page.emulateMedia({ reducedMotion: move === 'Fly' ? 'no-preference' : 'reduce' });
        await page.goto('/');
        for (const name of ['Choose world', 'Blank world', 'Try the trout', 'Wake up', 'Swing', 'Turn left']) {
            await button(page, name).click();
        }
        await picture(page, 'reply');
        const play = button(page, 'Play now');
        await expect(play).toBeInViewport({ ratio: .99 });
        await play.click();
        const launch = button(page, move + ' now');
        await expect(launch).toBeInViewport({ ratio: .99 });
        if (move === 'Swim') {
            await expect(launch).toHaveAccessibleDescription(/water.*new.*Archipelago/i);
        }
        await picture(page, 'choose');
        await button(page, 'Back to drawing').click();
        const source = (await worldFile(page)).world;
        expect(source.objects).toHaveLength(0);
        await button(page, 'Close').click();
        for (const name of ['Wake up', 'Swing', 'Turn left', 'Play now']) {
            await button(page, name).click();
        }
        await launch.click();
        await expect(button(page, move === 'Swim' ? 'Dive' : 'Exit Creation 1')).toBeVisible();
        await picture(page, 'arrival');
        await button(page, 'Edit world').click();
        const { world } = await worldFile(page);
        expect(world.objects).toHaveLength(1);
        const [copy] = world.objects;
        expect(copy.sketch.grid).toEqual(source.sketch.grid);
        expect(copy.parts).toContainEqual(
            expect.objectContaining({ whole: true, clip: expect.objectContaining({ name: 'Swing' }) })
        );
        expect(copy.libraryVersion).toBeTruthy();
    });
}

test('short path from a first stroke to a deliberate reply', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    const board = page.getByLabel('Drawing canvas');
    const box = (await board.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x - 24, y);
    const first = Date.now();
    await page.mouse.down();
    await page.mouse.move(x, y - 24, { steps: 6 });
    await page.mouse.move(x + 24, y, { steps: 6 });
    await page.mouse.up();
    const drawn = Date.now();
    await button(page, 'Wake up').click();
    await button(page, 'Turn right').click();
    await expect(page.getByText('Facing right')).toBeVisible();
    const replied = Date.now();
    console.log('Scripted drawing and reply in ms', drawn - first, replied - drawn);
    await test.info().attach('scripted-path', {
        body: JSON.stringify({ drawingMs: drawn - first, replyMs: replied - drawn }),
        contentType: 'application/json'
    });
    await picture(page, 'short-path');
    expect(replied - first).toBeLessThan(30_000);
});

test('closing offline between archive and arrival leaves one drawing after retry', async ({ page, context }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const paper = (await worldFile(page)).world;
    await button(page, 'Close').click();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    for (const action of ['Wake up', 'Swing', 'Play now']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Walk now')).toBeEnabled();
    await page.evaluate(() => {
        const open = IDBFactory.prototype.open;
        let library = false;
        IDBFactory.prototype.open = function (name, version) {
            const request = open.call(this, name, version);
            if (name === 'fjordfall-library') {
                library = true;
            }
            if (library && name === 'fjordfall') {
                request.addEventListener('success', (event) => {
                    event.stopImmediatePropagation();
                    document.title = 'World write held';
                });
            }
            return request;
        };
    });
    await button(page, 'Walk now').click();
    await expect(page).toHaveTitle('World write held');
    await expect(page.getByText('Saving copy…', { exact: true })).toBeVisible();
    await page.close();
    const retry = await context.newPage();
    await retry.goto('/#studio');
    const reopened = (await worldFile(retry)).world;
    expect(reopened).toEqual(paper);
    await retry.getByText('My library', { exact: true }).click();
    await expect(button(retry, 'Edit a copy')).toHaveCount(1);
    const file = retry.waitForEvent('download');
    await button(retry, 'Export library file').click();
    const archived = JSON.parse(await readFile(await (await file).path(), 'utf8'));
    expect(archived.world.sketch).toEqual(paper.sketch);
    await retry.getByText('My library', { exact: true }).click();
    await button(retry, 'Close').click();
    for (const action of ['Wake up', 'Swing', 'Play now', 'Walk now', 'Edit world']) {
        await button(retry, action).click();
    }
    const placed = (await worldFile(retry)).world;
    expect(placed.objects).toHaveLength(1);
    expect(placed.objects[0].libraryVersion).toBe(archived.id);
    expect(placed.objects[0].id).not.toBe(archived.world.objects[0].id);
    expect(placed.objects[0].parts?.[0].id).not.toBe(archived.world.objects[0].parts[0].id);
    await retry.getByText('My library', { exact: true }).click();
    await expect(retry.getByRole('heading', { name: 'My creations' })).toBeVisible();
    await expect(button(retry, 'Edit a copy')).toHaveCount(1, { timeout: 2000 });
});
