import { expect, test } from '@playwright/test';

import { button, picture, worldFile } from './studio-controls.ts';

for (const move of ['Swim', 'Walk', 'Fly']) {
    test('Wake and ' + move + ' with one moving copy after cancelling a first attempt', async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 568 });
        await page.emulateMedia({ reducedMotion: move === 'Fly' ? 'no-preference' : 'reduce' });
        await page.goto('/');
        for (const name of ['Choose world', 'Blank world', 'Draw', 'Try the trout', 'Wake up', 'Swing', 'Turn left']) {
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
