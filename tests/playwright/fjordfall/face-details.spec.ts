import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('give a purple pebble a smile and take off just the nose after reopening', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Colour #ab74ce').click();
    await button(page, 'Ellipse').click();
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    const radius = Math.min(box.width, box.height) * .18;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x - radius, y - radius);
    await page.mouse.down();
    await page.mouse.move(x + radius, y + radius);
    await page.mouse.up();
    await button(page, 'Fill').click();
    await canvas.click();

    for (const name of ['Make 3D', 'Bring to life', 'Face', 'Pair']) {
        await button(page, name).click();
    }
    const details = button(page, 'Details');
    await expect(details).toBeInViewport({ ratio: .99 });
    await details.click();
    const brows = page.getByRole('combobox', { name: 'Brows' });
    const nose = page.getByRole('combobox', { name: 'Nose' });
    const mouth = page.getByRole('combobox', { name: 'Mouth' });
    const preview = page.getByLabel('Face preview');
    const plain = await preview.screenshot();
    await brows.selectOption({ label: 'Soft' });
    await nose.selectOption({ label: 'Button' });
    await mouth.selectOption({ label: 'Smile' });
    await expect.poll(async () => (await preview.screenshot()).equals(plain)).toBe(false);
    await picture(page, 'smiling-pebble');
    await button(page, 'Keep face').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const original = (await worldFile(page)).world.objects[0];
    expect(original.faceDesign).toMatchObject({ style: 'Pair', brows: 'Soft', nose: 'Button', mouth: 'Smile' });
    await button(page, 'Close').click();
    await button(page, 'Creation 1').click();
    for (const name of ['Edit creation', 'Parts', 'Expression', 'Details']) {
        await button(page, name).click();
    }
    await expect(nose).toHaveValue('Button');
    await nose.selectOption({ label: 'None' });
    await button(page, 'Keep face').click();
    await button(page, 'Apply changes').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const updated = (await worldFile(page)).world.objects[0];
    const { nose: removed, ...remaining } = original.faceDesign!;
    expect(updated.faceDesign).toEqual(remaining);
    expect(updated.sketch).toEqual(original.sketch);
});
