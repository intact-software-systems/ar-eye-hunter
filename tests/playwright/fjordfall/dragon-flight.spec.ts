import { expect, test } from '@playwright/test';

import {
    button,
    drawDragon,
    picture,
    worldFile
} from './studio-controls.ts';

test('bring the drawn dragon wings to life and keep two editable flapping parts', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await drawDragon(page);
    const drawing = (await worldFile(page)).world.sketch;
    for (const name of ['Close', 'Make 3D', 'Parts', 'Find pairs']) {
        await button(page, name).click();
    }
    const sizes = [{ width: 320, height: 568 }, { width: 568, height: 320 }, page.viewportSize()!];
    const dialog = page.getByRole('dialog', { name: 'Find pairs' });
    async function inspectControls(stage: string) {
        for (const size of sizes) {
            await page.setViewportSize(size);
            await picture(page, stage + '-' + size.width);
            const undersized = await dialog.getByRole('button').evaluateAll((buttons) =>
                buttons.filter((button) => {
                    const { width, height } = button.getBoundingClientRect();
                    return Math.min(width, height) < 44;
                }).map((button) => button.getAttribute('aria-label') ?? button.textContent)
            );
            expect.soft(undersized, stage + ' at ' + size.width).toEqual([]);
            if (stage === 'dragon-pair') {
                await expect.soft(dialog.getByRole('button', { name: /^Nudge/ }).locator('svg:visible')).toHaveCount(
                    4,
                    { timeout: 1000 }
                );
            }
        }
    }
    await inspectControls('dragon-pair');
    await button(page, 'Try flapping').click();
    const preview = page.getByLabel('Wing preview');
    const keep = button(page, 'Keep flight');
    await expect(preview).toBeInViewport({ ratio: .99 });
    await expect(keep).toBeInViewport({ ratio: .99 });
    const rest = await preview.screenshot();
    await button(page, 'Resume preview').click();
    await expect.poll(async () => rest.equals(await preview.screenshot())).toBe(false);
    await inspectControls('dragon-flight');
    await keep.click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const dragon = (await worldFile(page)).world.objects[0];
    expect(dragon.abilities?.enabled).toContain('Fly');
    expect(dragon.travelDesign).toBeUndefined();
    expect(dragon.sketch.grid).toEqual(drawing.grid);
    expect(dragon.parts).toHaveLength(2);
    const [left, right] = dragon.parts!;
    for (const wing of [left, right]) {
        expect(wing).toMatchObject({ ability: 'Automatic', locked: false, clip: { name: 'Flap', loop: true } });
        expect(wing.blocks).toContain(wing.pivot);
    }
    const angles = left.clip!.keys.map((key) => key.rotation[2]);
    expect(angles.some(Boolean)).toBe(true);
    expect(right.clip!.keys.map((key) => key.rotation[2])).toEqual(angles.map((angle) => -angle || 0));
    await button(page, 'Close').click();
    await button(page, 'Creation 1').click();
    await button(page, 'Edit creation').click();
    await button(page, 'Parts').click();
    const edit = page.getByRole('combobox', { name: 'Edit part', exact: true });
    await edit.selectOption({ label: 'Right wing' });
    await expect(page.getByLabel('Part name')).toHaveValue('Right wing');
});
