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
    for (
        const action of [
            'Start drawing',
            'Try the trout',
            'Make 3D',
            'Home screen',
            'My library',
            'Keep as version',
            'Duplicate in library'
        ]
    ) {
        await button(page, action).click();
    }
    await context.setOffline(true);
    const visit = button(page, 'Living gallery');
    await expect(visit).toBeVisible({ timeout: 2000 });
    await visit.click();
    const gallery = page.getByRole('dialog', { name: 'Living gallery' });
    const angle = gallery.getByLabel('Viewing angle');
    await expect(angle).toHaveValue('0');
    await button(page, 'Play exhibit').click();
    await expect(angle).not.toHaveValue('0');
    await button(page, 'Pause exhibit').click();
    await angle.press('End');
    await expect(angle).toHaveValue('359');
    await gallery.getByLabel('Choose exhibit').selectOption({ index: 1 });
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
            'Try the trout',
            'Make 3D',
            'Moves',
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
