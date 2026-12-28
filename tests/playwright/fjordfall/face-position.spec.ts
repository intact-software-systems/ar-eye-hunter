import { expect, test } from '@playwright/test';

import {
    button,
    drawBoot,
    picture,
    worldFile
} from './studio-controls.ts';

test('shift the smile on a boot, reopen it and remove the mouth with its position', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    for (const name of ['Make 3D', 'Bring to life', 'Face', 'Pair', 'Pick spot']) {
        await button(page, name).click();
    }
    const picker = page.getByLabel('Face position blocks');
    const { width, height } = (await picker.boundingBox())!;
    // Centre the face on the upper part of the 35 by 29 boot, away from its toe.
    const step = Math.min(width / 37, height / 31);
    await picker.click({ position: { x: width / 2 - 8 * step, y: height / 2 - 4 * step } });
    await button(page, 'Details').click();
    await page.getByRole('combobox', { name: 'Brows' }).selectOption({ label: 'Bold' });
    await page.getByRole('combobox', { name: 'Nose' }).selectOption({ label: 'Button' });
    const mouth = page.getByRole('combobox', { name: 'Mouth' });
    await mouth.selectOption({ label: 'Smile' });
    const viewport = page.viewportSize()!;
    const preview = page.getByLabel('Face preview');
    const move = button(page, 'Move mouth');
    await expect(move).toBeVisible();
    await move.click();
    const right = button(page, 'Move right');
    const up = button(page, 'Move up');
    const done = button(page, 'Done moving');
    const centred = await preview.screenshot();
    await button(page, 'Move left').click();
    const reset = button(page, 'Reset position');
    await reset.click();
    await expect(reset).toBeDisabled();
    await right.click();
    await up.click();
    await expect.poll(async () => (await preview.screenshot()).equals(centred)).toBe(false);
    for (const size of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(size);
        await picture(page, 'move-mouth-' + size.width);
        for (const control of [preview, right, up, done]) {
            await expect.soft(control).toBeInViewport({ ratio: .99, timeout: 1500 });
        }
    }
    await page.setViewportSize(viewport);
    await done.click();
    await button(page, 'Keep face').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const original = (await worldFile(page)).world.objects[0].faceDesign;
    expect(original).toMatchObject({ positions: { mouth: { x: 1, y: 1 } } });
    await button(page, 'Close').click();
    for (const name of ['Creation 1', 'Edit creation', 'Parts', 'Expression', 'Details']) {
        await button(page, name).click();
    }
    await mouth.selectOption({ label: 'None' });
    await button(page, 'Keep face').click();
    await button(page, 'Apply changes').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const saved = (await worldFile(page)).world.objects[0].faceDesign;
    expect(saved).not.toHaveProperty('positions');
    expect(saved).not.toHaveProperty('mouth');
    expect(saved).toMatchObject({ brows: 'Bold', nose: 'Button', style: 'Pair' });
});
