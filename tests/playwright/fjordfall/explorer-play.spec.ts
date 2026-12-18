import { expect, test } from '@playwright/test';

import { enterGrasslandsAsFox, measureCoat } from './explorer-controls.ts';
import { button, picture } from './studio-controls.ts';

test('bring a custom explorer into the walking camera', async ({ page }) => {
    await enterGrasslandsAsFox(page);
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
    const pose = () => page.screenshot({ clip });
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
