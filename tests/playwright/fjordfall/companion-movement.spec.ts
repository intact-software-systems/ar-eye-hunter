import { expect, test } from '@playwright/test';
import { button, drawBoot, picture } from './studio-controls.ts';

test('give a hand-drawn boot flight and remember its movement after reload', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Make 3D').click();
    await button(page, 'Bring to life').click();
    await button(page, 'Companion').click();
    await expect(button(page, 'Ground')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Fly').click();
    await expect(button(page, 'Fly')).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'fly-choice');
    await button(page, 'Fjordfall · 0 objects').click();
    await button(page, 'Meet companion').click();
    await expect(button(page, 'My companion')).toBeVisible();
    await picture(page, 'flying');
    await button(page, 'Free flight').click();
    await button(page, 'Ascend').hover();
    await page.mouse.down();
    await expect(page.getByLabel('Flight height')).toHaveText(/^(?:[7-9]|[1-9]\d+) m$/);
    await page.mouse.up();
    await picture(page, 'aloft');
    await button(page, 'Return to avatar').click();
    await button(page, 'My companion').click();
    await expect(page.getByRole('dialog')).toContainText('Flying with you');
    await page.reload();
    await button(page, 'Enter world').click();
    await button(page, 'My companion').click();
    await expect(page.getByRole('dialog')).toContainText('Flying with you');
});

test('suggest flight for a winged drawing and allow another choice', async ({ page }) => {
    await page.goto('/');
    for (
        const name of [
            'Start drawing',
            'Try the trout',
            'Make 3D',
            'Bring to life',
            'Fly',
            'Keep Fly',
            'Bring to life',
            'Companion'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'Fly')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Ground').click();
    await expect(button(page, 'Ground')).toHaveAttribute('aria-pressed', 'true');
});
