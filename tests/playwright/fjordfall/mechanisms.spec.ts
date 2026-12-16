import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('build a motor on a drawing, change it to a hinge and undo that change', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Animate', 'Motor']) {
        await button(page, name).click();
    }
    await page.getByLabel('Turn around').selectOption('z');
    await page.getByLabel('Revolutions per minute').selectOption('60');
    await button(page, 'Reverse direction').click();
    await picture(page, 'motor');
    for (
        const name of [
            'Fit motor',
            'Preview clip',
            'Stop preview',
            'Hinge',
            'Fit hinge',
            'Undo',
            'Place in world',
            'Place'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects[0].parts).toMatchObject([{
        whole: true,
        axis: 'z',
        ability: 'Manual',
        clip: { name: 'Motor', loop: true, duration: 1, keys: [{ rotation: [0, 0, 0] }, { rotation: [0, 0, -360] }] }
    }]);
});
