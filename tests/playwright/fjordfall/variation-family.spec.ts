import { expect, test } from '@playwright/test';
import { extrude } from '../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';
import { button, picture, worldFile } from './studio-controls.ts';

test('pick up the first whale from three variations after deleting one branch offline', async ({ page, context }) => {
    const world = createWorld('bay');
    const objects = ['First whale', 'Red whale', 'Sky whale', 'Snow whale'].map((name, i) => ({
        ...createObject(world, 'whale' + i, { x: i * 3 - 4, z: 5 }),
        name,
        variationFamily: 'whales',
        sketch: extrude(
            ['   66666  ', '6 66666D6 ', '6666666666', '6  11111  '].map((row) => row.replaceAll('6', '6371'[i])),
            4
        )
    }));
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'whales.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...world, objects }))
    });
    await button(page, 'Red whale').click();
    await button(page, 'Shape').click();
    await page.getByText('More actions', { exact: true }).click();
    await button(page, 'Delete').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
    const family = page.getByRole('group', { name: 'Variations of First whale' });
    await expect(family.getByRole('button')).toHaveCount(3, { timeout: 2000 });
    await picture(page, 'whales');
    await family.getByRole('button', { name: 'First whale' }).click();
    await expect(button(page, 'First whale')).toHaveAttribute('aria-pressed', 'true');
    expect((await worldFile(page)).world.objects.map((item) => item.name)).toEqual([
        'First whale',
        'Sky whale',
        'Snow whale'
    ]);
});
