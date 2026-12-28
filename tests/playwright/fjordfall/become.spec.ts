import { expect, test } from '@playwright/test';

import {
    draftBootAndGoHome,
    measureCoat,
    saveVioletFox,
    selectBootDraft
} from './explorer-controls.ts';
import { button, picture } from './studio-controls.ts';

test('become my boot in another world and return to my fox', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await saveVioletFox(page);
    await draftBootAndGoHome(page);
    await button(page, 'Choose world').click();
    await button(page, 'Grasslands').click();
    const menu = button(page, 'Play menu');
    await button(page, 'Camera').click();
    await expect.poll(async () => (await measureCoat(page)).violet).toBeGreaterThan(40);
    const fox = await measureCoat(page);
    await picture(page, 'fox');
    await menu.click();
    await picture(page, 'menu');
    await button(page, 'Become a drawing').click();
    const drawing = await selectBootDraft(page);
    const thumbnail = page.locator('label').filter({ has: drawing }).locator('svg');
    expect((await thumbnail.boundingBox())!.width).toBeGreaterThanOrEqual(88);
    await expect(thumbnail).toBeInViewport({ ratio: .99 });
    const inks = await thumbnail.locator('path').evaluateAll((paths) => paths.map((path) => path.getAttribute('fill')));
    expect(inks).toEqual(expect.arrayContaining(['#ffad3c', '#cc4144', '#455366']));
    await picture(page, 'choose-boot');
    const become = button(page, 'Become');
    // Give the drawing and its source world the full row to keep similar drafts distinct.
    expect((await drawing.boundingBox())!.width).toBeGreaterThanOrEqual((await become.boundingBox())!.width - 1);
    await become.click();
    await expect.poll(async () => (await measureCoat(page)).gold).toBeGreaterThan(fox.gold + 100);
    expect((await measureCoat(page)).violet).toBeLessThan(10);
    await picture(page, 'boot');
    await menu.click();
    await button(page, 'Be myself').click();
    await expect.poll(async () => (await measureCoat(page)).violet).toBeGreaterThan(40);
    expect((await measureCoat(page)).gold).toBeLessThan(fox.gold + 50);
    await picture(page, 'myself');
});
