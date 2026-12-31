import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { advanceFrames, hasDrawingAndWater } from './rendering-checks.ts';
import { button, picture, worldFile } from './studio-controls.ts';
import { textContrast } from './text-contrast.ts';

async function readPlayerCoordinates(page: Page) {
    await button(page, 'Map').click();
    const map = page.getByRole('dialog', { name: 'Exploration map' });
    const coordinates = /You · (-?\d+, -?\d+) ·/.exec(await map.innerText());
    if (!coordinates) {
        throw Error('No player position on the map');
    }
    await button(page, 'Back').click();
    return coordinates[1];
}

async function launchTrout(page: Page, action: 'Step ashore in new Archipelago' | 'Swim now') {
    await page.goto('/');
    for (const choice of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Play in world', action]) {
        await button(page, choice).click();
    }
    await expect(button(page, action === 'Step ashore in new Archipelago' ? 'Make it hop' : 'Dive')).toBeVisible();
}

async function expectWholeTrout(page: Page, label = 'Fjordfall landscape') {
    const canvas = page.getByLabel(label);
    await expect(canvas).toBeInViewport();
    await expect.poll(async () =>
        page.evaluate(hasDrawingAndWater, {
            // The adjacent Back button's amber focus ring can enter a rounded screenshot crop.
            bytes: label === 'Photo preview'
                ? await canvas.evaluate((preview: HTMLCanvasElement) => preview.toDataURL().split(',')[1])
                : (await canvas.screenshot()).toString('base64'),
            drawing: 'whole trout' as const,
            minimumWater: 0
        })
    ).toBe(true);
}

test('Play from an edited swimmer frames the placed fish and keeps unapplied changes', async ({ page }) => {
    const start = new Date('2026-01-01T12:00:00Z');
    await page.clock.install({ time: start });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    for (
        const action of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago',
            'Keep here',
            'Edit world'
        ]
    ) {
        await button(page, action).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    const before = await worldFile(page);
    for (const action of ['Close', 'Edit creation', 'Shape', 'Edit details', 'Shape by touch']) {
        await button(page, action).click();
    }
    await page.getByRole('group', { name: 'Shape by hand' }).getByRole('button', { name: 'Cancel' }).click();
    const name = page.getByLabel('Object name');
    await name.fill('River trout');
    await name.press('Enter');
    await expect(button(page, 'Editing')).toBeVisible();
    await page.clock.pauseAt(new Date(start.getTime() + 120000));
    await button(page, 'Enter world').click();
    await expect(button(page, 'Follow fish')).toBeVisible();
    await advanceFrames(page, 8);
    await picture(page, 'play-edited-swimmer');
    await expectWholeTrout(page);
    await button(page, 'Edit world').click();
    expect((await worldFile(page)).world).toEqual(before.world);
    await button(page, 'Close').click();
    await button(page, 'Create').click();
    await expect(name).toHaveValue('River trout');
    await expect(button(page, 'Apply changes')).toBeEnabled();
});

test('a reduced-motion visit frames the whole swimmer on a postcard', async ({ page }) => {
    const start = new Date('2026-01-01T12:00:00Z');
    await page.clock.install({ time: start });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 844 });
    await launchTrout(page, 'Swim now');
    await button(page, 'Edit world').click();
    await page.clock.pauseAt(new Date(start.getTime() + 120000));
    await button(page, 'Visit creation').click();
    await expect(button(page, 'Follow fish')).toBeVisible();
    await advanceFrames(page, 16);
    await button(page, 'Play menu').click();
    await button(page, 'Photo mode').click();
    await picture(page, 'visit-swimmer');
    await expectWholeTrout(page, 'Photo preview');
});

test('the shore drawing stays in view when turning an idle phone upright', async ({ page }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await launchTrout(page, 'Step ashore in new Archipelago');
    await picture(page, 'shore-before-turn');
    await expectWholeTrout(page);
    await page.setViewportSize({ width: 320, height: 568 });
    await picture(page, 'shore-after-turn');
    await expectWholeTrout(page);
});

test('continue offline and visit the selected shore drawing without another release', async ({ page, context }) => {
    await launchTrout(page, 'Step ashore in new Archipelago');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.close();
    await context.setOffline(true);
    const back = await context.newPage();
    await back.goto('/');
    await expect(button(back, 'Continue')).toHaveAccessibleDescription(/Build.*Archipelago/);
    await button(back, 'Continue').click();
    await expect(button(back, 'Edit creation')).toBeVisible();
    const visit = button(back, 'Visit creation');
    await expect(visit).toBeInViewport({ ratio: 1, timeout: 3000 });
    await picture(back, 'visit-selected');
    await visit.click();
    await expect(button(back, 'Edit world')).toBeVisible();
    await expect(button(back, 'Make it hop')).toBeHidden();
    await expectWholeTrout(back);
    await picture(back, 'offline-visit');
    await button(back, 'Edit world').click();
    const { world } = await worldFile(back);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].sketch.grid).toEqual(world.sketch.grid);
});

test('Resume offers the camera to find a moved trout without taking control', async ({ page }) => {
    await page.goto('/');
    for (
        const name of [
            'Start drawing',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago',
            'Release fish'
        ]
    ) {
        await button(page, name).click();
    }
    const shore = await readPlayerCoordinates(page);
    for (const name of ['Edit fish', 'Apply changes', 'Move again', 'Water']) {
        await button(page, name).click();
    }
    for (let spot = 0; spot < 4; spot++) {
        await button(page, 'Next water spot').click();
    }
    await button(page, 'Move here').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const moved = (await worldFile(page)).world;
    await button(page, 'Close').click();
    await button(page, 'Resume play').click();
    expect(await readPlayerCoordinates(page)).toBe(shore);
    const follow = button(page, 'Follow fish');
    await expect(follow).toBeInViewport({ ratio: .98 });
    await expect(follow).toHaveAccessibleDescription('Bring the fish into view without steering it', { timeout: 1500 });
    await picture(page, 'find-moved-fish');
    expect.soft(await follow.evaluate(textContrast)).toBeGreaterThanOrEqual(4.5);
    await follow.click();
    await expect(button(page, 'Feed fish')).toBeVisible();
    await expect(button(page, 'Become fish')).toBeVisible();
    await expectWholeTrout(page);
    await picture(page, 'following-moved-fish');
    await button(page, 'Edit world').click();
    expect((await worldFile(page)).world).toEqual(moved);
});
