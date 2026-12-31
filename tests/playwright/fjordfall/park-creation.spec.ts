import { expect, test } from '@playwright/test';

import {
    button,
    drawInQuickWorld,
    fillSquare,
    placementPrecision,
    worldFile
} from './studio-controls.ts';

test('sink stationary treasure, reposition and cancel without changing its saved depth', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Archipelago');
    await button(page, 'Draw mine').click();
    await fillSquare(page);
    for (const label of ['Make 3D', 'Place in world', 'Water']) {
        await button(page, label).click();
    }
    const stay = button(page, 'Keep as is');
    await expect(stay).toBeInViewport({ ratio: .98 });
    await stay.click();
    await expect(button(page, 'Hide underwater')).toBeInViewport({ ratio: .98 });
    await placementPrecision(page);
    // Water prefers room for swimming. Start on the one-metre shelf to test a deeper search.
    await page.getByRole('spinbutton', { name: 'X', exact: true }).fill('-13');
    await page.getByRole('spinbutton', { name: 'Z', exact: true }).fill('7.5');
    await button(page, 'Lower to bottom').click();
    const height = page.getByRole('spinbutton', { name: 'Height (m)' });
    const shallow = Number(await height.inputValue());
    expect(shallow).toBe(-1);
    await button(page, 'Hide underwater').click();
    const depth = Number(await height.inputValue());
    expect(depth).toBeLessThan(shallow);
    expect(depth).toBeLessThan(-2);
    await page.getByLabel('Placement angle').selectOption('Top');
    await button(page, 'Hide tools').click();
    const canvas = page.getByLabel('Fjordfall landscape');
    await expect.poll(async () => (await canvas.boundingBox())!.height).toBeGreaterThan(398);
    for (const action of ['Powers', 'Undo adjustment', 'More tools', 'Cancel', 'Place']) {
        await expect(button(page, action)).toBeInViewport({ ratio: .98 });
    }
    await button(page, 'Place').click();
    await button(page, 'Move again').click();
    await placementPrecision(page);
    await button(page, 'Raise to surface').click();
    await expect(height).toHaveValue('0');
    await button(page, 'Cancel').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Enter world').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].height).toBe(depth);
    expect(world.objects[0].swim).toBeUndefined();
});
test('retry a blocked road after a turn and cycle available spots without committing', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    for (const label of ['Ideas', 'Use starter', 'Make 3D', 'Place in world', 'Air', 'Road', 'Rotate']) {
        await button(page, label).click();
    }
    await expect(button(page, 'Place')).toBeDisabled();
    await expect(button(page, 'Try nearby road')).toBeInViewport({ ratio: .98 });
    await button(page, 'Try nearby road').click();
    await expect(button(page, 'Place')).toBeEnabled();
    await placementPrecision(page);
    const z = page.getByRole('spinbutton', { name: 'Z', exact: true });
    const before = await z.inputValue();
    await button(page, 'Next road spot').click();
    const x = page.getByRole('spinbutton', { name: 'X', exact: true });
    expect([await x.inputValue(), await z.inputValue()]).not.toEqual(['0', before]);
    await button(page, 'Cancel').click();
    expect((await worldFile(page)).world.objects).toHaveLength(0);
});

test('offers a single undo for the arrival, then retires it when the object moves', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    for (const label of ['Ideas', 'Use starter', 'Make 3D', 'Place in world', 'Air', 'Place']) {
        await button(page, label).click();
    }
    const undo = button(page, 'Undo placement');
    await expect(undo).toBeInViewport({ ratio: .98 });
    await button(page, 'Move again').click();
    await expect(undo).toHaveCount(0);
    await button(page, 'Land').click();
    await button(page, 'Place').click();
    await undo.click();
    await expect(undo).toHaveCount(0);
    const { world } = await worldFile(page);
    expect(world.objects).toMatchObject([{ height: 4 }]);
});
