import { expect, test } from '@playwright/test';
import { button, drawBoot, picture } from './studio-controls.ts';

test('a drawn boot wakes up, greets me and lets me choose its motion immediately', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Bring to life').click();
    const hero = page.getByLabel('Living drawing');
    await expect(hero).toBeVisible();
    await expect(page.getByRole('dialog')).toContainText('Hello, Creation 1!');
    await expect(button(page, 'Make a friend')).toBeEnabled();
    await picture(page, 'hello');
    await expect(button(page, 'Replay awakening')).toBeVisible({ timeout: 10000 });
    await button(page, 'Replay awakening').click();
    await expect(hero).toBeVisible();
    await button(page, 'Spin').click();
    await expect(hero).toHaveCount(0);
    await expect(page.getByLabel('Spin preview')).toBeVisible();
    await button(page, 'Cancel').click();
    await expect(button(page, 'Place in world')).toBeVisible();
});

test('reduced motion keeps a still greeting and the paused swimming preview available', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life']) {
        await button(page, name).click();
    }
    const hero = page.getByLabel('Living drawing');
    await expect(hero).toBeVisible();
    await expect(button(page, 'Skip awakening')).toHaveCount(0);
    await picture(page, 'still');
    await button(page, 'Swim').click();
    await expect(button(page, 'Resume preview')).toBeVisible();
    await expect(hero).toHaveCount(0);
    await button(page, 'Back').click();
    await expect(button(page, 'Replay awakening')).toBeVisible();
    await expect(hero).toHaveCount(0);
});
