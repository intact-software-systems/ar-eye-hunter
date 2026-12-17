import { expect, test } from '@playwright/test';

import {
    button,
    drawBoot,
    picture,
    place,
    worldFile
} from './studio-controls.ts';

test('attach a saved trout to a boot and play with the invention as one creation', async ({ page }) => {
    test.setTimeout(120000);
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await place(page);
    await page.getByRole('banner').getByRole('button', { name: 'Draw', exact: true }).click();
    if (await button(page, 'Clear').isVisible()) {
        await button(page, 'Clear').click();
    }
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Parts').click();
    await button(page, 'Combine').click();
    await button(page, 'Half').click();
    await expect(page.getByLabel('Invention preview')).toBeVisible();
    await picture(page, 'invention');
    await button(page, 'Attach part').click();
    await button(page, 'Undo').click();
    await button(page, 'Redo').click();
    await button(page, 'Combine').click();
    await page.getByLabel('Copy from').selectOption({ label: 'Creation 1 · My creations' });
    await button(page, 'Quarter').click();
    await button(page, 'Bottom').click();
    await button(page, 'Turn view').click();
    await button(page, 'Attach part').click();
    await button(page, 'Try it').click();
    await expect(button(page, 'Restart')).toBeVisible();
    await button(page, 'Back').click();
    await button(page, 'Place in world').click();
    await button(page, 'Road').click();
    await button(page, 'Place').click();
    await button(page, 'Parts').click();
    await page.getByLabel('Edit part').selectOption({ index: 1 });
    await expect(page.getByLabel('Part name')).toHaveValue('Creation 1');
    await button(page, 'Spin').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Enter world').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(2);
    expect(world.objects[0].parts).toBeUndefined();
    expect(world.objects[1].parts).toHaveLength(2);
    expect(world.objects[1].parts?.[1].name).toBe('Creation 1 (2)');
    expect(world.objects[1].parts?.[1].blocks.length).toBeLessThan(world.objects[1].parts![0].blocks.length);
    expect(world.objects[1].parts?.[0]).toMatchObject({ name: 'Creation 1', clip: { name: 'Spin' } });
});

test('explain an empty workshop and cancel a preview without attaching a part', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Parts', 'Combine']) {
        await button(page, name).click();
    }
    await expect(page.getByText(/Place a drawing in a world/)).toBeVisible();
    await button(page, 'Cancel').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await page.getByRole('banner').getByRole('button', { name: 'Draw', exact: true }).click();
    if (await button(page, 'Clear').isVisible()) {
        await button(page, 'Clear').click();
    }
    for (const name of ['Try the trout', 'Make 3D', 'Parts', 'Combine', 'Full', 'Left']) {
        await button(page, name).click();
    }
    const dialog = page.getByRole('dialog');
    expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await dialog.getByRole('button', { name: 'Top', exact: true }).click();
    await expect(button(page, 'Attach part')).toBeEnabled();
    await button(page, 'Cancel').click();
    await button(page, 'Parts').click();
    await expect(page.getByLabel('Edit part').getByRole('option')).toHaveCount(1);
});
