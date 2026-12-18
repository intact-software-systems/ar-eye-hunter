import { expect, test } from '@playwright/test';

import {
    button,
    drawDragon,
    picture,
    worldFile
} from './studio-controls.ts';

test('teach the left dragon wing a joint dance and keep its twin flapping', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await drawDragon(page);
    for (const name of ['Make 3D', 'Parts', 'Find pairs', 'Try flapping', 'Keep flight', 'Actions', 'Animate']) {
        await button(page, name).click();
    }
    await page.getByLabel('Animate target').selectOption({ label: 'Left wing' });
    await button(page, 'Teach a joint').click();
    const surface = page.getByLabel('Motion surface');
    await expect(surface).toBeVisible();
    const box = (await surface.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 60, y, { steps: 12 });
    await page.mouse.move(x + 60, y, { steps: 18 });
    await page.mouse.up();
    const original = page.viewportSize()!;
    for (const size of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(size);
        await picture(page, 'review-' + size.width);
        for (const name of ['Replay recording', 'Keep recording', 'Discard recording']) {
            await expect.soft(button(page, name), name + ' at ' + size.width).toBeInViewport({
                ratio: .99,
                timeout: 1000
            });
        }
    }
    await page.setViewportSize(original);
    await button(page, 'Replay recording').click();
    await picture(page, 'wing-dance');
    await button(page, 'Keep recording').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const dragon = (await worldFile(page)).world.objects[0];
    const [left, right] = dragon.parts!;
    expect(right).toMatchObject({ name: 'Right wing', clip: { name: 'Flap' } });
    expect(left).toMatchObject({
        name: 'Left wing',
        axis: 'z',
        ability: 'Automatic',
        clip: { name: 'Joint dance', loop: true }
    });
    // The two hinges meet opposite edges of the 20-pixel body on the same row and depth.
    expect(left.pivot).toBe(right.pivot - 21);
    const { keys } = left.clip!;
    const angles = keys.map((key) => key.rotation[2]);
    expect(Math.min(...angles)).toBeLessThan(0);
    expect(Math.max(...angles)).toBeGreaterThan(0);
    for (const key of keys) {
        expect(key.translation).toEqual([0, 0, 0]);
    }
});
