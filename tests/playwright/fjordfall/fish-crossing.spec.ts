import { expect, test } from '@playwright/test';

import { littleFjordVillage } from '../../../apps/fjordfall/src/games/village/little-fjord-village.ts';
import { extrude } from '../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { createObject } from '../../../apps/fjordfall/src/world/fjord-world.ts';

import { button, picture } from './studio-controls.ts';

function fishVillage() {
    const village = littleFjordVillage('fjord');
    const slices = [
        '   2222   ',
        '  222222  ',
        ' 22777222 ',
        '2227772222',
        '2227772222',
        '2217777122',
        ' 22777722 ',
        '  277772  ',
        '  227722  ',
        ' 22777722 '
    ].map((row) => [row]);
    const fish = {
        ...createObject(village, 'fish', { x: -5, z: 6 }),
        name: 'Golden fish',
        sketch: extrude(slices[0], 10, slices)
    };
    return { ...village, objects: [...village.objects, fish] };
}

test('an imported village can opt into a visit and use an ordinary golden fish as its crossing', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'fish.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(fishVillage()))
    });
    await button(page, 'Enter world').click();
    await button(page, 'Quick build').click();
    await page.getByText('Village', { exact: true }).click();
    const residents = button(page, 'Show residents');
    await residents.click();
    await expect(residents).toBeHidden();
    await page.getByLabel('Village drawing').selectOption('fish');
    await button(page, 'Use as crossing').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Resume play').click();
    await expect(button(page, 'Quick build')).toBeVisible();
    await picture(page, 'fish');
    await button(page, 'Play menu').click();
    await expect(button(page, 'Hide residents')).toBeVisible();
});
