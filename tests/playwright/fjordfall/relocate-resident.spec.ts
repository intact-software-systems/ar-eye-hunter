import { expect, test } from '@playwright/test';

import { failDatabaseOpen } from './fail-database-open.ts';
import {
    button,
    drawInQuickWorld,
    holdWorldSave,
    worldFile
} from './studio-controls.ts';

test('a resident swims, then walks ashore without losing its identity or its neighbour offline', async ({ page, context }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Archipelago');
    for (
        const name of [
            'Try the trout',
            'Make 3D',
            'Place in world',
            'Land',
            'Place here',
            'Edit tools',
            'Shape',
            'Make a copy',
            'Land',
            'Place here',
            'Edit tools'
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
    await button(page, 'Apply changes').click();
    await expect(button(page, 'Move here')).toBeEnabled({ timeout: 2500 });
    await expect(button(page, 'Water')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Cancel').click();
    expect((await worldFile(page)).world.objects).toEqual([neighbour, original]);
    await button(page, 'Close').click();
    await button(page, 'Apply changes').click();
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

    for (const name of ['Close', 'Edit tools', 'Edit creation', 'Powers']) {
        await button(page, name).click();
    }
    await movement.getByRole('button', { name: 'Walk', exact: true }).click();
    await button(page, 'Switch to Walk').click();
    await button(page, 'Apply changes').click();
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
