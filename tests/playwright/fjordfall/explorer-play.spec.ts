import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('bring a custom explorer into the walking camera', async ({ page }) => {
    await page.goto('/');
    await button(page, 'My explorer').click();
    await button(page, 'Fox').click();
    await page.getByRole('combobox', { name: 'Coat' }).selectOption('Violet');
    await button(page, 'Keep explorer').click();
    await expect(page.getByText('Explorer saved on this device.')).toBeVisible();
    await button(page, 'Done').click();
    await button(page, 'Choose world').click();
    await button(page, 'Grasslands').click();
    await expect(button(page, 'Camera')).toBeVisible();
    await picture(page, 'first-person');
    await button(page, 'Camera').click();
    await expect.poll(() =>
        page.evaluate(() => {
            const source = document.querySelector('canvas')!;
            const capture = document.createElement('canvas');
            capture.width = 180;
            capture.height = 240;
            const context = capture.getContext('2d')!;
            return new Promise<number>((resolve) =>
                requestAnimationFrame(() => {
                    context.drawImage(source, 0, 0, 180, 240);
                    const pixels = context.getImageData(55, 90, 70, 140).data;
                    let violet = 0;
                    for (let i = 0; i < pixels.length; i += 4) {
                        const [r, g, b] = pixels.subarray(i, i + 3);
                        if (b > r * 1.12 && r > g * 1.23 && b > 70) {
                            violet++;
                        }
                    }
                    resolve(violet);
                })
            );
        })
    ).toBeGreaterThan(40);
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
