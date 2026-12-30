import { expect, test } from '@playwright/test';

import { failDatabaseOpen } from './fail-database-open.ts';
import { holdWorldSave } from './hold-world-save.ts';
import { button, drawInQuickWorld, worldFile } from './studio-controls.ts';

test('a resident swims, then walks ashore without losing its identity or its neighbour offline', async ({ page, context }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Archipelago');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Place in world',
            'Land',
            'Place here',
            'Build tools',
            'Shape',
            'Make a copy',
            'Land',
            'Place here',
            'Build tools'
        ]
    ) {
        if (name === 'Make a copy') {
            await page.getByText('More actions', { exact: true }).click();
        }
        await button(page, name).click();
    }
    const [neighbour, original] = (await worldFile(page)).world.objects;
    await button(page, 'Close').click();
    await button(page, 'Edit creation').click();
    await button(page, 'Powers').click();
    const movement = page.getByRole('group', { name: 'Movement', exact: true });
    await movement.getByRole('button', { name: 'Swim', exact: true }).click();
    await expect(button(page, 'Choose water')).toBeVisible({ timeout: 1200 });
    await button(page, 'Choose water').click();
    await expect(button(page, 'Move here')).toBeEnabled({ timeout: 2500 });
    await expect(button(page, 'Water')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Cancel').click();
    expect((await worldFile(page)).world.objects).toEqual([neighbour, original]);
    await button(page, 'Close').click();
    await button(page, 'Choose water').click();
    await failDatabaseOpen(page, 'fjordfall', 'once');
    await button(page, 'Move here').click();
    await expect(page.getByText(/Could not save the move/)).toBeVisible();
    expect((await worldFile(page)).world.objects).toEqual([neighbour, original]);
    await button(page, 'Close').click();
    await button(page, 'Move here').click();
    const [first, swimmer] = (await worldFile(page)).world.objects;
    expect(first).toEqual(neighbour);
    expect(swimmer).toMatchObject({ id: original.id, name: original.name, sketch: original.sketch });
    expect(swimmer.swim).toBeDefined();
    expect([swimmer.x, swimmer.z]).not.toEqual([original.x, original.z]);

    for (const name of ['Close', 'Build tools', 'Edit creation', 'Powers']) {
        await button(page, name).click();
    }
    await movement.getByRole('button', { name: 'Walk', exact: true }).click();
    await button(page, 'Switch to Walk').click();
    await button(page, 'Choose land').click();
    await expect(button(page, 'Move here')).toBeEnabled();
    await expect(button(page, 'Land')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Preview')).toBeVisible();
    await page.evaluate(holdWorldSave, false);
    await button(page, 'Move here').click();
    await expect(button(page, 'Saving')).toHaveText('Moving');
    await expect(button(page, 'Cancel')).toBeDisabled();
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    await expect(button(page, 'Saved')).toBeVisible();
    await context.setOffline(true);
    await page.reload();
    const objects = (await worldFile(page)).world.objects;
    expect(objects).toHaveLength(2);
    expect(objects[0]).toEqual(neighbour);
    expect(objects[1]).toMatchObject({
        id: original.id,
        name: original.name,
        sketch: original.sketch,
        travelDesign: { gait: { kind: 'Walk' } }
    });
    expect(objects[1].swim).toBeUndefined();
    expect([objects[1].x, objects[1].z]).not.toEqual([swimmer.x, swimmer.z]);
});

test('Build shows how to walk a swimmer ashore and Undo restores the swimmer', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Swim',
            'Choose world',
            'Archipelago',
            'Release fish',
            'Edit world'
        ]
    ) {
        await button(page, name).click();
    }
    const powers = button(page, 'Powers');
    await expect(powers).toContainText('Swim', { timeout: 1500 });
    for (const [width, height] of [[320, 568], [568, 320], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await expect(powers).toBeInViewport({ ratio: .98, timeout: 1800 });
        const rect = (await powers.boundingBox())!;
        expect(Math.min(rect.width, rect.height)).toBeGreaterThanOrEqual(44);
        await expect(page.getByText('Walk, crawl or swim? Open Powers')).toBeInViewport({ ratio: .98, timeout: 800 });
        await expect(button(page, 'Abilities')).toBeInViewport({ ratio: .98, timeout: 900 });
        await page.screenshot({ path: test.info().outputPath('swim-build-' + width + '.jpg') });
    }
    const before = (await worldFile(page)).world.objects;
    await button(page, 'Close').click();
    for (const name of ['Powers', 'Walk', 'Switch to Walk']) {
        await button(page, name).click();
    }
    const land = button(page, 'Choose land');
    await expect(land).toBeVisible({ timeout: 1500 });
    await button(page, 'Test as is').click();
    await expect(page.getByText('Test only', { exact: true })).toBeVisible();
    const next = page.getByText('To keep it, go Back → Choose land → Move here');
    for (const [width, height] of [[1366, 768], [820, 1180], [390, 844], [844, 390], [320, 568], [568, 320]]) {
        await page.setViewportSize({ width, height });
        await page.screenshot({ path: test.info().outputPath('test-walk-' + width + '.jpg') });
        await expect.soft(next).toBeInViewport({ ratio: .98, timeout: 500 });
        await expect(button(page, 'Back')).toBeInViewport({ ratio: .98 });
        if (height <= 390) {
            const tips = button(page, 'Show controls');
            const top = (await tips.boundingBox())!.y;
            const bottom = await next.evaluate((cue) => cue.parentElement!.getBoundingClientRect().bottom);
            expect.soft(bottom, 'Tips clear of test controls at ' + width).toBeLessThanOrEqual(top);
        }
    }
    await button(page, 'Back').click();
    for (const [width, height] of [[320, 568], [568, 320], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await expect(land).toBeInViewport({ ratio: .98 });
        const rect = (await land.boundingBox())!;
        expect(Math.min(rect.width, rect.height)).toBeGreaterThanOrEqual(44);
    }
    await land.click();
    await expect(button(page, 'Land')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Move here').click();
    await expect(powers).toContainText('Walk');
    await button(page, 'Steer it').click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await page.keyboard.down('w');
    await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible({ timeout: 4000 });
    await page.keyboard.up('w');
    await button(page, 'Edit world').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.objects).toEqual(before);
});
