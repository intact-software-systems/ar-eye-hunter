import { expect, test } from '@playwright/test';
import {
    button,
    picture,
    place,
    placementPrecision,
    worldFile
} from './studio-controls.ts';
test('snap a second drawing to a side, cancel, attach and move the pair as one', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Draw').last().click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    for (const cancel of [true, false]) {
        await button(page, 'Place in world').click();
        await button(page, 'More tools').click();
        await page.getByText('Snap to creation', { exact: true }).click({ timeout: 2500 });
        await page.getByLabel('Target face').selectOption('Right');
        await button(page, 'Preview snap').click();
        await expect(button(page, 'Attach & place')).toBeEnabled();
        if (cancel) {
            await button(page, 'Cancel').click();
        }
    }
    await picture(page, 'attach');
    await button(page, 'Attach & place').click();
    await button(page, 'Build tools').click();
    await expect(button(page, 'Ungroup')).toBeVisible();
    await button(page, 'Undo').click();
    await expect(page.getByRole('heading', { name: 'Objects · 1', exact: true })).toBeVisible();
    await button(page, 'Redo').click();
    await button(page, 'Creation 2').click();
    await button(page, 'Move group').click();
    await placementPrecision(page);
    await page.getByRole('spinbutton', { name: 'Z', exact: true }).fill('3');
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(2);
    const [first, second] = world.objects;
    expect(first.group).toBe(first.id);
    expect(second.group).toBe(first.id);
    expect(second.x).toBeGreaterThan(first.x);
    expect(second.z).toBeCloseTo(3);
    expect(second.libraryVersion).toBeTruthy();
});

test('preview by keyboard, recover from a buried snap and align without linking', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Draw').last().click();
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    await button(page, 'More tools').click();
    await page.getByText('Snap to creation', { exact: true }).press('Enter');
    await page.getByLabel('Target face').selectOption('Bottom');
    await button(page, 'Preview snap').press('Enter');
    await expect(page.getByText(/would go below ground/)).toBeVisible();
    await page.getByLabel('Target face').selectOption('Top');
    await page.getByRole('combobox', { name: 'Across' }).selectOption('1');
    await page.getByLabel('Attach and move together in Build').uncheck();
    await button(page, 'Preview snap').scrollIntoViewIfNeeded();
    await picture(page, 'snap-points');
    await button(page, 'Preview snap').press('Enter');
    await expect(button(page, 'Place')).toBeFocused({ timeout: 1600 });
    await expect(page.getByText(/Aligned with Creation 1/)).toBeVisible();
    await button(page, 'Place').press('Enter');
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(2);
    expect(world.objects[1].height).toBeGreaterThan(0);
    expect(world.objects.every((o) => !o.group)).toBe(true);
});
