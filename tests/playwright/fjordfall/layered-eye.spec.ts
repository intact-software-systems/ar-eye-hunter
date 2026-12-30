import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('keep the layered eye and animated tail when adding a fin after reload', async ({ page, hasTouch }) => {
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Colour #f56726']) {
        await button(page, name).click();
    }
    await button(page, 'More tools').click();
    const canvas = page.getByLabel('Drawing canvas');
    async function paintPupil() {
        const { width, height } = (await canvas.boundingBox())!;
        const cell = Math.min(width, height) / 64;
        const position = { x: width / 2 + (14.5 - 32) * cell, y: height / 2 + (33.5 - 32) * cell };
        if (hasTouch) {
            await canvas.tap({ position });
        }
        else {
            await canvas.click({ position });
        }
    }
    await paintPupil();
    await button(page, 'Layers').click();
    await button(page, 'Add layer').click();
    await page.getByRole('combobox', { name: 'Layer depth' }).selectOption('2');
    await button(page, 'Done').click();
    await button(page, 'Colour #fff0d6').click();
    await paintPupil();
    for (const name of ['Make 3D', 'Play in world', 'Swim', 'Try suggested parts']) {
        await button(page, name).click();
    }
    await expect(page.getByLabel('Eye', { exact: true })).toBeChecked();
    await button(page, 'Pause preview').click();
    await picture(page, 'layered-eye-preview');
    for (const name of ['Choose world', 'Archipelago', 'Release fish', 'Edit world']) {
        await button(page, name).click();
    }

    const { world } = await worldFile(page);
    const fish = world.objects[0];
    expect(fish.sketch).not.toHaveProperty('layers');
    expect(fish.sketch.overrides[14414]).toBe(3);
    const eye = fish.parts?.find((part) => part.name === 'Eye');
    expect.soft(eye?.blocks).toEqual([18510, 22606]);
    expect(eye?.blocks).toContain(eye?.pivot);
    await page.reload();
    const reopened = await worldFile(page);
    expect(reopened.world.objects[0].parts).toEqual(fish.parts);

    await page.getByText('My library', { exact: true }).click();
    await button(page, 'Edit a copy').click();
    await button(page, 'Camera').click();
    await page.getByLabel('Choose angle').selectOption('Back');
    await expect(page.getByLabel('Camera view', { exact: true })).toHaveText('Back');
    await button(page, 'Done').click();
    await button(page, 'Parts').click();
    const part = page.getByRole('combobox', { name: 'Edit part', exact: true });
    await part.selectOption({ label: 'Eye' });
    expect(await part.inputValue()).not.toBe(eye?.id);
    await expect.soft(page.getByText('✓ 2 blocks selected')).toBeVisible({ timeout: 1500 });
    await picture(page, 'layered-eye-visible');
    await button(page, 'Hide').click();
    await expect(button(page, 'Show')).toBeEnabled();
    await picture(page, 'layered-eye-hidden');

    // Add a decoration to the already animated tail on this second pass.
    await button(page, 'Show').click();
    for (const name of ['Play in world', 'Swim', 'Add fin']) {
        await button(page, name).click();
    }
    const picker = page.getByLabel('Fin position blocks');
    const bounds = (await picker.boundingBox())!;
    const position = { x: bounds.width * .85, y: bounds.height * .5 };
    if (hasTouch) {
        await picker.tap({ position });
    }
    else {
        await picker.click({ position });
    }
    for (const name of ['Keep', 'Choose world', 'Archipelago', 'Place in world']) {
        await page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
    }
    const copy = (await worldFile(page)).world.objects[0];
    const mount = copy.swimDesign?.fin;
    expect(copy.sketch).toEqual(fish.sketch);
    expect(copy.swimDesign?.heading).toBe('Left');
    expect(mount).toBeDefined();
    const tail = copy.parts?.find((part) => part.name === 'Tail');
    expect(tail?.blocks).toContain(Math.floor(mount!.face / 6));
    expect(tail?.clip?.name).toBe('Tail beat');
    expect(copy.parts).toEqual(fish.parts?.map((part) => ({ ...part, id: expect.any(String) })));
});
