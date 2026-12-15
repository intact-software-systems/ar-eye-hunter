import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    hasTroutAndWater,
    picture,
    worldFile
} from './studio-controls.ts';

async function drawBoot(page: Page) {
    const rect = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const scale = Math.min(rect.width, rect.height) / 64;
    function point([x, y]: number[]) {
        return [rect.x + rect.width / 2 + (x - 31.5) * scale, rect.y + rect.height / 2 + (y - 31.5) * scale] as const;
    }
    async function stroke(path: number[][]) {
        await page.mouse.move(...point(path[0]));
        await page.mouse.down();
        for (const pixel of path.slice(1)) {
            await page.mouse.move(...point(pixel), { steps: 4 });
        }
        await page.mouse.up();
    }

    await button(page, 'Colour #ffad3c').click();
    await stroke([[17, 17], [32, 17], [31, 33], [34, 36], [44, 36], [48, 39], [49, 45], [15, 45], [17, 17]]);
    await button(page, 'Fill').click();
    await page.mouse.click(...point([21, 24]));
    await button(page, 'Colour #cc4144').click();
    await button(page, 'Brush').click();
    await stroke([[26, 25], [26, 26]]);
    await button(page, 'Colour #455366').click();
    await stroke([[16, 45], [48, 45]]);
}

test('preview a painted boot and confirm a smaller swimmer without shrinking the original', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    for (const name of ['Make 3D', 'Bring to life', 'Swim']) {
        await button(page, name).click();
    }
    const preview = page.getByLabel('Swimming preview');
    await expect(preview).toBeVisible();
    await button(page, 'Pause preview').click();
    await expect.poll(async () => page.evaluate(hasTroutAndWater, (await preview.screenshot()).toString('base64')))
        .toBe(true);
    await expect(page.getByText('Swimming copy · 75%')).toBeVisible();
    await picture(page, 'swimming-boot');
    await button(page, 'Choose world').click();
    await button(page, 'Archipelago').click();
    await button(page, 'Turn fish').click();
    await button(page, 'Back').click();
    await button(page, 'Sky Islands').click();
    await expect(button(page, 'Release fish')).toBeEnabled();
    await button(page, 'Back').click();
    await button(page, 'Archipelago').click();
    await expect(page.getByLabel('Release position')).toContainText('90°');
    await button(page, 'Undo placement').click();
    await expect(button(page, 'Place at 75%')).toBeEnabled();
    await picture(page, 'release-boot');
    await button(page, 'Release at 75%').click();
    await expect(button(page, 'Follow fish')).toBeVisible();
    await picture(page, 'boot-shore');
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.terrain?.landscape).toBe('Archipelago');
    expect(world.objects).toMatchObject([{ scale: .75, turns: 0, swim: { mode: 'Free swim' } }]);
    await button(page, 'Fjordfall · 0 objects · 2').click();
    await button(page, 'Create').click();
    await button(page, 'Place in world').click();
    await expect(page.getByLabel('Creation size')).toHaveValue('1');
    await button(page, 'Cancel').click();
    const original = await worldFile(page);
    expect(original.world.objects).toEqual([]);
    expect(original.world.sketch).toEqual(world.objects[0].sketch);
});

test('a full canvas swims in the pond while a shallow destination stays blocked', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'Fill').click();
    await page.getByLabel('Drawing canvas').click();
    for (const name of ['Make 3D', 'Bring to life', 'Swim']) {
        await button(page, name).click();
    }
    await expect(page.getByLabel('Swimming preview')).toBeVisible();
    await expect(page.getByText('Swimming copy · 50%')).toBeVisible();
    await picture(page, 'full-canvas');
    await button(page, 'Choose world').click();
    await button(page, 'Archipelago').click();
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText(/another world/i);
    await expect(page.getByRole('button', { name: /^Release/ })).toHaveCount(0);
    await button(page, 'Back').click();
    await button(page, 'Sky Islands').click();
    await button(page, 'Place at 50%').click();
    const { world } = await worldFile(page);
    expect(world.terrain?.landscape).toBe('Sky Islands');
    expect(world.objects).toMatchObject([{ scale: .5 }]);
});
