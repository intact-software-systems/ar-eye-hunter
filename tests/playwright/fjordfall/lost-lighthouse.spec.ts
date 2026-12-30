import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('sail to the dark lighthouse and relight it, then replay aboard the same boat', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Adventures').click();
    await picture(page, 'adventures');
    await button(page, 'The Lost Lighthouse').click();
    await button(page, 'Use starter').click();
    await button(page, 'Boat').click();
    await picture(page, 'choose-boat');
    await button(page, 'Start adventure').click();
    const first = page.getByText(/Quest 0 \/ 3 · Collect Sunstone/);
    const lit = page.getByText('Lighthouse lit!');
    await expect(first).toBeVisible();
    await expect(lit).toBeHidden();
    const exit = page.getByRole('button', { name: /^Exit / });
    await expect(exit).toBeVisible();
    await picture(page, 'dark');
    await page.keyboard.down('w');
    await expect(lit).toBeVisible({ timeout: 18000 });
    await page.keyboard.up('w');
    await picture(page, 'lit');
    await expect(button(page, 'Keep lighthouse in Story Harbour')).toBeVisible();
    await button(page, 'Replay').click();
    await expect(first).toBeVisible();
    await expect(exit).toBeVisible();
    await expect(lit).toBeHidden();
    await picture(page, 'reset');

    await button(page, 'Edit world').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Enter world').click();
    await expect(first).toBeVisible();
    await expect(lit).toBeHidden();
    await page.keyboard.down('w');
    await expect(lit).toBeVisible({ timeout: 18000 });
    await page.keyboard.up('w');
    await button(page, 'Keep lighthouse in Story Harbour').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects.some((item) => item.name === 'Lost Lighthouse')).toBe(true);
    expect(world.name).toContain('Story Harbour');
});

test.describe('reduced motion and missing lighthouse model', () => {
    test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

    test('fly a drawing through the sea gate and still light the beacon', async ({ page }) => {
        await page.goto('/');
        await button(page, 'Settings').click();
        await page.getByLabel('Graphics quality').selectOption('Medium');
        await button(page, 'Close').click();
        await button(page, 'Start drawing').click();
        await button(page, 'Ideas').click();
        await button(page, 'Use starter').click();
        await expect(button(page, 'Saved')).toBeVisible();
        await button(page, 'Build').click();
        await button(page, 'Games').click();
        await button(page, 'Adventures').click();
        await button(page, 'The Lost Lighthouse').click();
        await button(page, 'My drawing').click();
        await button(page, 'Fly').click();
        const beacon = /\/assets\/atlas-beacon\.[^/]+\.glb$/;
        await page.route(beacon, (route) => route.abort('failed'));
        const missing = page.waitForRequest(beacon);
        await button(page, 'Start adventure').click();
        await missing;
        await expect(button(page, 'Exit My drawing')).toBeVisible();
        await picture(page, 'flying-trout');
        await page.keyboard.down('w');
        await expect(page.getByText('Lighthouse lit!')).toBeVisible({ timeout: 18000 });
        await page.keyboard.up('w');
        await picture(page, 'fallback');

        await button(page, 'Edit world').click();
        await expect(button(page, 'My creations')).toHaveAttribute('aria-pressed', 'true');
        await expect(button(page, 'Saved')).toBeVisible();
        const { world } = await worldFile(page);
        expect(world.objects.filter((item) => item.name === 'My drawing')).toHaveLength(1);
    });
});

test('Rocky passage leaves the route visible and the obstacle editable', async ({ page }) => {
    await page.goto('/');
    for (const name of ['Choose world', 'Adventures', 'The Lost Lighthouse', 'Use starter']) {
        await button(page, name).click();
    }
    await page.getByRole('checkbox', { name: 'Rocky passage' }).check();
    await button(page, 'Start adventure').click();
    await expect(page.getByRole('button', { name: /^Exit / })).toBeVisible();
    await page.keyboard.down('w');
    await expect(page.getByText(/Quest 1 \/ 3/)).toBeVisible({ timeout: 16000 });
    await page.keyboard.up('w');
    await picture(page, 'rocky');
    await expect(page.getByText('Lights on')).toBeHidden();
    await button(page, 'Edit world').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toContainEqual(expect.objectContaining({ name: 'Split Rock', solid: true }));
});
