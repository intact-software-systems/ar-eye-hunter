import { expect, test } from '@playwright/test';

import { enterAsFox, measureCoat } from './explorer-controls.ts';
import { button, picture } from './studio-controls.ts';

test('bring a custom explorer into the walking camera', async ({ page }) => {
    await enterAsFox(page, 'Grasslands');
    await picture(page, 'first-person');
    await button(page, 'Camera').click();
    await expect.poll(async () => (await measureCoat(page)).violet).toBeGreaterThan(40);
    await picture(page, 'violet-fox');
});

test('reduced motion shows a still walking pose only on request', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await button(page, 'My explorer').click();
    await button(page, 'Fox').click();
    const box = (await page.getByLabel('Explorer preview').boundingBox())!;
    // Exclude the overlaid Walk button so its pressed state cannot pass for a change of pose.
    const clip = { ...box, x: box.x + box.width / 4, width: box.width / 2 };
    async function pose() {
        // The selected design reaches WebGL on the next frame, after the editor updates.
        await page.evaluate(() =>
            new Promise<void>((resolve) => {
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
            })
        );
        return page.screenshot({ clip });
    }
    const standing = await pose();
    const walk = button(page, 'Walk');
    await walk.click();
    await expect.poll(async () => standing.equals(await pose()), { timeout: 2500 }).toBe(false);
    const bouncing = await pose();
    await picture(page, 'still-bounce');
    expect(await pose()).toEqual(bouncing);
    await page.getByRole('combobox', { name: 'Movement' }).selectOption('Glide');
    await expect.poll(async () => bouncing.equals(await pose())).toBe(false);
    const gliding = await pose();
    await picture(page, 'still-glide');
    expect(await pose()).toEqual(gliding);
    await walk.click();
    await expect.poll(async () => standing.equals(await pose())).toBe(true);
});

test('run down the bank and keep swimming during gestures in the fjord', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await enterAsFox(page, 'Fjordfall');
    await button(page, 'Camera').click();
    await expect.poll(async () => (await measureCoat(page)).violet).toBeGreaterThan(40);
    expect((await measureCoat(page)).overWater).toBe(false);
    await page.keyboard.down('w');
    try {
        await picture(page, 'running');
        await expect.poll(async () => (await measureCoat(page)).overWater, { timeout: 30000 }).toBe(true);
    }
    finally {
        await page.keyboard.up('w');
    }
    await picture(page, 'swimming');
    const swimming = await measureCoat(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await button(page, 'Play menu').click();
    await page.getByRole('combobox', { name: 'Play speed' }).selectOption('0.25');
    for (const name of ['Wave', 'Crouch', 'Celebrate']) {
        await button(page, 'Play menu').click();
        await button(page, name).click();
        const posture = await measureCoat(page);
        // Allow the arms to move. Standing on the water raises the coat by about 30 sampled rows.
        expect.soft(posture.row, name).toBeGreaterThan(swimming.row - 16);
        await picture(page, 'swim-' + name);
    }
});
