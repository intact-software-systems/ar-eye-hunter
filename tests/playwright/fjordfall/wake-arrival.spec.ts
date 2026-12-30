import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

import { failDatabaseOpen } from './fail-database-open.ts';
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
        for (
            const name of [
                'Choose world',
                'Blank world',
                'Ideas',
                'Use starter',
                'More tools',
                'Pose',
                'Swing',
                'Turn left'
            ]
        ) {
            await button(page, name).click();
        }
        await picture(page, 'reply');
        const play = button(page, 'Choose how to play');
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
        for (const name of ['Pose', 'Swing', 'Turn left', 'Choose how to play']) {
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
    await button(page, 'More tools').click();
    await button(page, 'Pose').click();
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
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const paper = (await worldFile(page)).world;
    await button(page, 'Close').click();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    for (const action of ['More tools', 'Pose', 'Swing', 'Choose how to play']) {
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
    await button(retry, 'Copies, gifts & files').click();
    const file = retry.waitForEvent('download');
    await button(retry, 'Export library file').click();
    const archived = JSON.parse(await readFile(await (await file).path(), 'utf8'));
    expect(archived.world.sketch).toEqual(paper.sketch);
    await retry.getByText('My library', { exact: true }).click();
    await button(retry, 'Close').click();
    for (const action of ['More tools', 'Pose', 'Swing', 'Choose how to play', 'Walk now', 'Edit world']) {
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

for (const exit of ['Escape', 'Browser Back', 'Change movement']) {
    test(exit + ' returns from choosing how to play to the same preview', async ({ page }) => {
        await page.goto('/');
        for (
            const name of ['Start drawing', 'Ideas', 'Use starter', 'More tools', 'Pose', 'Swing', 'Choose how to play']
        ) {
            await button(page, name).click();
        }
        await expect(button(page, 'Swim now')).toBeVisible();
        await expect(page.getByRole('region', { name: 'Choose a destination' })).toBeFocused({ timeout: 1500 });
        if (exit === 'Escape') {
            await page.keyboard.press('Escape');
        }
        else if (exit === 'Browser Back') {
            await page.goBack();
        }
        else {
            await button(page, exit).click();
        }
        await expect(button(page, 'Swing')).toHaveAttribute('aria-pressed', 'true', { timeout: 1500 });
        await expect(button(page, 'Choose how to play')).toBeFocused({ timeout: 1500 });
        await page.keyboard.press('Escape');
        await expect(button(page, 'Pose')).toBeVisible();
        expect((await worldFile(page)).world.objects).toHaveLength(0);
    });
}

test('a save error keeps the copy warning beside the available moves', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'More tools', 'Pose', 'Swing', 'Choose how to play']) {
        await button(page, name).click();
    }
    await failDatabaseOpen(page, 'fjordfall-library', 'once');
    await button(page, 'Fly now').click();
    const chooser = page.getByRole('region', { name: 'Choose a destination' });
    await expect(chooser).toContainText('Could not save the copy', { timeout: 2500 });
    await expect(button(page, 'Fly now')).toBeEnabled();
    await expect(chooser).toContainText('place a copy and play. Your drawing stays here.', { timeout: 1500 });
});
