import { expect, test } from '@playwright/test';

import { enterAsFox, measureCoat } from './explorer-controls.ts';
import { button, picture } from './studio-controls.ts';

test('see my explorer gesture on foot with reduced motion and return to the Play menu', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 320, height: 568 });
    await enterAsFox(page, 'Grasslands');
    const menu = button(page, 'Play menu');
    const speed = page.getByRole('combobox', { name: 'Play speed' });
    await menu.click();
    await picture(page, 'gestures');
    for (const name of ['Wave', 'Crouch', 'Celebrate']) {
        await expect(button(page, name)).toBeInViewport({ ratio: .99, timeout: 2000 });
    }
    await page.setViewportSize({ width: 568, height: 320 });
    await picture(page, 'gestures-landscape');
    const panel = page.getByRole('dialog', { name: 'Play menu' });
    const overflow = await panel.evaluate((element) => element.scrollHeight - element.clientHeight);
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(button(page, 'Reset')).toBeInViewport({ ratio: .99 });
    const smallest = await panel.locator('button:visible, select:visible').evaluateAll((controls) =>
        Math.min(...controls.map((control) => {
            const { width, height } = control.getBoundingClientRect();
            return Math.min(width, height);
        }))
    );
    expect(smallest).toBeGreaterThanOrEqual(44);
    await page.setViewportSize({ width: 320, height: 568 });
    await speed.selectOption('0.25');
    await menu.click();
    await button(page, 'Wave').click();
    await expect(speed).toBeHidden();
    await expect.poll(async () => (await measureCoat(page)).violet).toBeGreaterThan(40);
    const standing = await measureCoat(page);
    await picture(page, 'wave');
    await menu.click();
    await button(page, 'Crouch').click();
    await expect.poll(async () => (await measureCoat(page)).row).toBeGreaterThan(standing.row + 3);
    await picture(page, 'crouch');
    await menu.click();
    await button(page, 'Celebrate').click();
    await expect.poll(async () => (await measureCoat(page)).row).toBeLessThan(standing.row - 3);
    await picture(page, 'celebrate');
    await menu.click();
    await speed.selectOption('0');
    await menu.click();
    await expect(button(page, 'Wave')).toHaveCount(0);
    await speed.selectOption('1');
    await button(page, 'Free flight').click();
    await menu.click();
    await expect(button(page, 'Wave')).toHaveCount(0);
    await button(page, 'Close').click();
    await button(page, 'Return to avatar').click();
    await menu.click();
    await expect(button(page, 'Wave')).toBeVisible();
});
