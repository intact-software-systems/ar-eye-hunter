import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('browse one moving exhibit at a time offline and return to the same library', async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    for (const action of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, action).click();
    }
    const name = page.getByLabel('Object name');
    await name.fill('A rainbow trout swimming through the north fjord');
    await name.press('Enter');
    await expect(button(page, 'Saved')).toBeVisible();
    for (const action of ['Home screen', 'My library', 'Keep as version']) {
        await button(page, action).click();
    }
    const visit = button(page, 'Living gallery');
    const gallery = page.getByRole('dialog', { name: 'Living gallery' });
    const exhibits = gallery.getByLabel('Choose exhibit');
    const selected = exhibits.locator('option:checked');
    await visit.click();
    await expect(selected).toHaveText(/^1 · A rainbow trout/);
    await expect(exhibits).toHaveCSS('appearance', 'none');
    await button(page, 'Back to library').click();
    await button(page, 'Copies, gifts & files').click();
    await button(page, 'Duplicate in library').click();
    await context.setOffline(true);
    await expect(visit).toBeVisible({ timeout: 2000 });
    await visit.click();
    await picture(page, 'first-exhibit');
    await expect.soft(selected).toHaveText(/^1 of 2 · A rainbow trout/, { timeout: 1500 });
    await expect.soft(exhibits).not.toHaveCSS('appearance', 'none', { timeout: 1500 });
    await expect(exhibits).toBeInViewport({ ratio: 1 });
    expect(await gallery.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    const angle = gallery.getByLabel('Viewing angle');
    await expect(angle).toHaveValue('0');
    await button(page, 'Play exhibit').click();
    await expect(angle).not.toHaveValue('0');
    await button(page, 'Pause exhibit').click();
    await angle.press('End');
    await expect(angle).toHaveValue('359');
    await exhibits.selectOption({ index: 1 });
    await expect(selected).toHaveText(/^2 of 2 · A rainbow trout/, { timeout: 1500 });
    await expect(gallery.locator('canvas')).toHaveCount(1);
    await expect(button(page, 'Back to library')).toBeInViewport();
    await picture(page, 'exhibit');
    await button(page, 'Back to library').click();
    await expect(visit).toBeFocused();
    await expect(gallery).toHaveCount(0);
});

test('a motor can perform in the gallery without changing the home world', async ({ page }) => {
    await page.goto('/#studio');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (
        const action of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Powers',
            'Animate',
            'Motor',
            'Fit motor',
            'Place in world',
            'Place'
        ]
    ) {
        await button(page, action).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects[0].parts).toMatchObject([{ clip: { name: 'Motor' } }]);
    await page.getByText('My library', { exact: true }).click();
    for (const action of ['Save creation', 'Living gallery', 'Play exhibit']) {
        await button(page, action).click();
    }
    await expect(page.getByLabel('Viewing angle')).not.toHaveValue('0');
    await button(page, 'Pause exhibit').click();
    await picture(page, 'motor-in-gallery');
    await button(page, 'Back to library').click();
    await page.keyboard.press('Escape');
    expect((await worldFile(page)).world).toEqual(world);
});
