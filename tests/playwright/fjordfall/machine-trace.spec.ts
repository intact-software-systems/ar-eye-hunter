import { expect, test } from '@playwright/test';

import { createTrout } from '../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';
import { placementBounds } from '../../../apps/fjordfall/src/world/geometry/placement-bounds.ts';
import { addPageStyle } from '../page-headers/add-page-style.ts';
import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('follow a saved switch to a crane and back before lifting its parcel', async ({ page }) => {
    const world = { ...createWorld('bay'), sketch: createTrout() };
    const crane = { ...createObject(world, 'crane', { x: 0, z: 0 }), name: 'Crane' };
    const lever = { ...createObject(world, 'lever', { x: 0, z: 7.6 }), name: 'Lever', scale: .5 };
    const parcel = {
        ...crane,
        id: 'parcel',
        name: 'Parcel',
        scale: .5,
        cargo: 'Lift',
        height: placementBounds(crane, world.terrain).top
    };
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'machine.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...world, objects: [crane, lever, parcel] }))
    });
    for (
        const name of [
            'Crane',
            'Animate',
            'Crane & gripper',
            'Fit gripper',
            'Lever',
            'Abilities',
            'Advanced rules · 0',
            'Add switch'
        ]
    ) {
        await button(page, name).click();
    }
    await page.getByRole('checkbox', { name: /Crane.*Gripper/ }).check();
    await button(page, 'Connect switch').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Lever').click();
    const name = 'Switch Lever to Crane · Whole creation · Gripper';
    const link = page.getByRole('img', { name });
    await expect(link).toBeVisible();
    await expect(button(page, name)).toBeInViewport();
    await picture(page, 'lever');
    await button(page, 'Select Crane').click();
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(link).toBeVisible();
    await expect(button(page, name)).toBeInViewport();
    await picture(page, 'crane');
    await page.setViewportSize({ width: 480, height: 320 });
    await button(page, 'Expand tools').click();
    for (const [width, height, scale] of [[480, 320, 100], [480, 320, 125], [320, 480, 125], [320, 480, 100]]) {
        await page.setViewportSize({ width, height });
        await addPageStyle(page, ':root { font-size: ' + scale + '% }');
        const stage = (await page.getByLabel('Fjordfall landscape').boundingBox())!;
        for (const marker of ['Trace Switch Lever', 'Trace Crane · Whole creation · Gripper']) {
            await expect.poll(() =>
                button(page, marker).evaluate((node, stage) => {
                    const rect = node.getBoundingClientRect();
                    return rect.width >= 44 && rect.height >= 44 &&
                        rect.left >= stage.x && rect.right <= stage.x + stage.width &&
                        rect.top >= stage.y && rect.bottom <= stage.y + stage.height &&
                        node.scrollHeight <= node.clientHeight && node.scrollWidth <= node.clientWidth &&
                        [rect.left + 6, rect.right - 6].every((x) =>
                            [rect.top + 6, rect.bottom - 6].every((y) => node.contains(document.elementFromPoint(x, y)))
                        );
                }, stage), { message: marker + ' at ' + width + ' and ' + scale + '%' }).toBe(true);
        }
        await picture(page, 'expanded-' + width + '-' + scale);
    }
    await button(page, 'Shrink tools').click();
    await page.setViewportSize({ width: 844, height: 390 });
    await button(page, 'Select Lever').press('Enter');
    await expect(button(page, 'Select Crane')).toBeFocused();
    await button(page, 'Trace Crane · Whole creation · Gripper').click();
    await expect(button(page, 'Select Lever')).toBeVisible();
    await button(page, 'Trace Switch Lever').click();
    await expect(button(page, name)).toBeFocused();
    await button(page, 'Parcel').click();
    await expect(link).toBeHidden();
    await expect(page.getByRole('group', { name: 'Machine connections' })).toBeHidden();
    await button(page, 'Enter world').click();
    await button(page, 'Interact with Lever').click();
    await expect(page.getByText('Gripped Parcel', { exact: true })).toBeVisible();
    await button(page, 'Edit world').click();
    const saved = await worldFile(page);
    expect(saved.world.objects[1].rules).toMatchObject([{ trigger: 'Interact', actions: [{ target: 'crane' }] }]);
    expect(saved.world.objects[2].x).toEqual(0);
});
